/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ComparePlan,
    CompoundPlan,
    ConstantPlan,
    ElemMatchPlan,
    ICondition,
    IFilterVisitor,
    IFiltersVisitor,
    IPlanInterpreter,
    KeyValueOperand,
    KeyValueResolved,
    MatchPlan,
    ModPlan,
    NullCheckPlan,
    OneOfPlan,
    PlanCompareOperator,
    SizePlan,
} from '@rapiq/core';
import {
    AdapterError,
    interpretPlan,
    planCondition,
} from '@rapiq/core';
import type { IFiltersAdapter, SqlKeyValueSourceBase } from '../adapter';
import { LIKE_ESCAPE_CHARACTER, escapeLikePattern } from '../helpers';
import type { VisitorOptions } from './types';

const MATCH_OPERATORS : Record<MatchPlan['pattern']['mode'], string> = {
    starts: 'startsWith',
    ends: 'endsWith',
    contains: 'contains',
    regex: 'regex',
};

const COMPARE_SYMBOLS : Record<PlanCompareOperator, string> = {
    eq: '=',
    lt: '<',
    lte: '<=',
    gt: '>',
    gte: '>=',
};

/**
 * Renders a condition tree into SQL fragments by interpreting its
 * {@link ConditionPlan}: operator semantics (complement law, IN
 * decomposition, case-fold policy, pattern derivation, value
 * validation) are decided by the core lowering — this visitor only
 * renders primitives through the adapter's dialect hooks.
 */
export class FiltersVisitor implements IFiltersVisitor<IFiltersAdapter>,
    IFilterVisitor<IFiltersAdapter>,
    IPlanInterpreter<IFiltersAdapter> {
    protected adapter : IFiltersAdapter;

    protected options : VisitorOptions;

    constructor(
        adapter: IFiltersAdapter,
        options: VisitorOptions = {},
    ) {
        this.adapter = adapter;
        this.options = options;
    }

    // -----------------------------------------------------------

    visitFilters(expr: ICondition): IFiltersAdapter {
        return this.run(expr);
    }

    visitFilter(expr: ICondition): IFiltersAdapter {
        return this.run(expr);
    }

    protected run(expr: ICondition) : IFiltersAdapter {
        const plan = planCondition(expr, { caseSensitive: this.options.caseSensitive });

        if (!plan) {
            return this.adapter;
        }

        return interpretPlan(plan, this);
    }

    // -----------------------------------------------------------

    compound(plan: CompoundPlan): IFiltersAdapter {
        const adapter = this.adapter.child();
        const visitor = new FiltersVisitor(adapter, this.options);

        for (const child of plan.children) {
            interpretPlan(child, visitor);
        }

        this.adapter.merge(adapter, plan.operator, plan.negated);

        return adapter;
    }

    constant(plan: ConstantPlan): IFiltersAdapter {
        return this.adapter.whereRaw(plan.verdict ? '1 = 1' : '1 = 0');
    }

    nullCheck(plan: NullCheckPlan): IFiltersAdapter {
        const resolved = this.resolveKeyValue(plan.field);

        if (resolved) {
            return this.keyValue(plan, resolved);
        }

        return this.adapter.whereRaw(
            `${this.adapter.buildField(plan.field)} is ${plan.negated ? 'not ' : ''}null`,
        );
    }

    compare(plan: ComparePlan): IFiltersAdapter {
        const resolved = this.resolveKeyValue(plan.field);

        if (resolved) {
            return this.keyValue(plan, resolved);
        }

        const fold = plan.caseFold && this.isCaseFoldableField(plan.field);
        const value = this.bindValue(plan.field, plan.value);

        if (plan.negated) {
            const field = this.adapter.buildField(plan.field);
            const placeholder = this.adapter.buildParamPlaceholder();
            const sql = fold ?
                `${this.adapter.caseFold(field)} <> ${this.adapter.caseFold(placeholder)}` :
                `${field} <> ${placeholder}`;

            return this.whereComplement(field, sql, value);
        }

        if (fold) {
            const field = this.adapter.buildField(plan.field);

            return this.adapter.whereRaw(
                `${this.adapter.caseFold(field)} = ${this.adapter.caseFold(this.adapter.buildParamPlaceholder())}`,
                value,
            );
        }

        return this.adapter.where(plan.field, COMPARE_SYMBOLS[plan.op], value);
    }

    /**
     * Render the IN/NOT IN four-case contract: a null member also
     * matches the absence of a value (IS NULL); the negated form is
     * the exact complement.
     */
    oneOf(plan: OneOfPlan): IFiltersAdapter {
        const resolved = this.resolveKeyValue(plan.field);

        if (resolved) {
            return this.keyValue(plan, resolved);
        }

        const values = plan.values.map((value) => this.bindValue(plan.field, value));
        const field = this.adapter.buildField(plan.field);
        const nullCondition = `${field} is ${plan.negated ? 'not ' : ''}null`;

        let inCondition : string;

        const matchesValues = plan.caseFold &&
            this.isCaseFoldableField(plan.field) &&
            values.some((value) => typeof value === 'string');

        if (
            matchesValues
        ) {
            const placeholders = values.map((value) => {
                const placeholder = this.adapter.buildParamPlaceholder();

                return typeof value === 'string' ? this.adapter.caseFold(placeholder) : placeholder;
            });

            inCondition = `${this.adapter.caseFold(field)} ${plan.negated ? 'not ' : ''}in(${placeholders.join(', ')})`;
        } else {
            inCondition = `${field} ${plan.negated ? 'not ' : ''}in(${this.adapter.buildParamsPlaceholders(values).join(', ')})`;
        }

        if (!plan.includesNull) {
            if (plan.negated) {
                return this.whereComplement(field, inCondition, ...values);
            }

            return this.adapter.whereRaw(inCondition, ...values);
        }

        return this.adapter.whereRaw(
            `(${inCondition} ${plan.negated ? 'and' : 'or'} ${nullCondition})`,
            ...values,
        );
    }

    /**
     * Anchored operators render as LIKE on every dialect: a regex
     * predicate is not index-usable (measured on mysql: a full scan
     * where the LIKE range scan reads the matching rows only), and
     * the LIKE family is what every other backend adapter emits.
     * `regexp` stays reserved for the `regex` operator.
     */
    match(plan: MatchPlan): IFiltersAdapter {
        this.refuseKeyValue(plan.field, MATCH_OPERATORS[plan.pattern.mode]);

        if (plan.pattern.mode !== 'regex') {
            const escaped = escapeLikePattern(
                plan.pattern.text,
                this.adapter.isLikeBracketWildcard?.() ?? false,
            );

            let pattern : string;

            if (plan.pattern.mode === 'starts') {
                pattern = `${escaped}%`;
            } else if (plan.pattern.mode === 'ends') {
                pattern = `%${escaped}`;
            } else {
                pattern = `%${escaped}%`;
            }

            return this.whereLike(plan.field, pattern, plan.negated, plan.ignoreCase);
        }

        const field = this.adapter.buildField(plan.field);
        const sql = this.adapter.regexp(
            field,
            this.adapter.buildParamPlaceholder(),
            plan.ignoreCase,
        );

        if (plan.negated) {
            return this.whereComplement(field, `not (${sql})`, plan.regexSource);
        }

        return this.adapter.whereRaw(sql, plan.regexSource);
    }

    mod(plan: ModPlan): IFiltersAdapter {
        this.refuseKeyValue(plan.field, 'mod');

        const divisorPlaceholder = this.adapter.buildParamPlaceholder();
        const remainderPlaceholder = this.adapter.buildParamPlaceholder();
        const sql = this.adapter.mod(this.adapter.buildField(plan.field), divisorPlaceholder, remainderPlaceholder);

        return this.adapter.whereRaw(sql, plan.divisor, plan.remainder);
    }

    /**
     * An array-length check needs per-dialect JSON-array support
     * (json_array_length/JSON_LENGTH/cardinality), so `size` stays
     * unsupported; on a served key it is refused like any operator
     * the key-value rendering has no row for.
     */
    size(plan: SizePlan): IFiltersAdapter {
        this.refuseKeyValue(plan.field, 'size');

        throw AdapterError.featureUnsupported('filters:size');
    }

    // no `itself` declaration: a joined relation row is not a scalar
    // column, so SQL has no rendering for the element itself.

    elemMatch(plan: ElemMatchPlan): IFiltersAdapter {
        this.refuseKeyValue(plan.field, 'elemMatch');

        const oldPrefix = this.adapter.getFieldPrefix();

        this.adapter.setFieldPrefix(`${oldPrefix}${plan.field}.`);

        try {
            return interpretPlan(plan.condition, this);
        } finally {
            this.adapter.setFieldPrefix(oldPrefix);
        }
    }

    // -----------------------------------------------------------

    protected resolveKeyValue(field: string) : KeyValueResolved<SqlKeyValueSourceBase> | undefined {
        return this.adapter.resolveKeyValue?.(field);
    }

    /**
     * Render a plan on a key-value served key as correlated `exists`
     * subqueries. An `exists` is never UNKNOWN, so each negated form is
     * the exact complement of its positive twin by construction. A null
     * check tests for a row with a non-null value: a row whose value is
     * NULL hydrates as null, so it is null to the filter as well.
     */
    protected keyValue(
        plan: NullCheckPlan | ComparePlan | OneOfPlan,
        resolved: KeyValueResolved<SqlKeyValueSourceBase>,
    ) : IFiltersAdapter {
        if (plan.kind === 'null-check') {
            const [sql, params] = this.buildKeyValueExists(resolved);

            return this.adapter.whereRaw(plan.negated ? sql : `not ${sql}`, ...params);
        }

        if (plan.kind === 'compare') {
            if (plan.op !== 'eq') {
                throw AdapterError.operatorUnsupported(plan.op, plan.field);
            }

            const [sql, params] = this.buildKeyValueExists(
                resolved,
                [this.encodeKeyValue(resolved, plan.field, plan.value)],
                [plan.caseFold && typeof plan.value === 'string'],
            );

            return this.adapter.whereRaw(plan.negated ? `not ${sql}` : sql, ...params);
        }

        // fold per operand: only an original string is compared
        // case-insensitively; a custom encode may turn `true` into
        // 'TRUE', which must still match exactly.
        const [sql, params] = this.buildKeyValueExists(
            resolved,
            plan.values.map((value) => this.encodeKeyValue(resolved, plan.field, value)),
            plan.values.map((value) => plan.caseFold && typeof value === 'string'),
        );

        if (!plan.includesNull) {
            return this.adapter.whereRaw(plan.negated ? `not ${sql}` : sql, ...params);
        }

        const [nullSql, nullParams] = this.buildKeyValueExists(resolved);

        return this.adapter.whereRaw(
            plan.negated ?
                `(not ${sql} and ${nullSql})` :
                `(${sql} or not ${nullSql})`,
            ...params,
            ...nullParams,
        );
    }

    /**
     * Render `exists (select 1 from <table> <kv> where <kv>.<fk> =
     * <root>.<parentKey> [and <condition>] and <kv>.<key> = ?
     * [and (<operands>) | and <kv>.<value> is not null])`. The table's
     * `condition` and each operand's `condition` are interpreted through
     * the plan like any filter, with fields resolved against the
     * key-value table. `fold[i]` case-folds the i-th operand's value
     * comparison. Without operands it is the presence check of a null
     * filter, so it requires a non-null value.
     */
    protected buildKeyValueExists(
        resolved: KeyValueResolved<SqlKeyValueSourceBase>,
        operands?: KeyValueOperand[],
        fold: boolean[] = [],
    ) : [string, unknown[]] {
        if (!this.adapter.buildKeyValueSubquery) {
            throw AdapterError.featureUnsupported('filters:key-value');
        }

        const { source: table } = resolved;
        const { adapter: scope, from } = this.adapter.buildKeyValueSubquery(resolved);

        if (table.condition) {
            this.renderInto(scope, table.condition);
        }

        scope.where(table.keyColumn || 'name', '=', resolved.key);

        if (operands && operands.length > 0) {
            const valueColumn = scope.buildField(table.valueColumn || 'value');
            const groups = scope.child();

            operands.forEach((operand, index) => {
                const group = groups.child();
                const placeholder = group.buildParamPlaceholder();

                group.whereRaw(
                    fold[index] ?
                        `${group.caseFold(valueColumn)} = ${group.caseFold(placeholder)}` :
                        `${valueColumn} = ${placeholder}`,
                    operand.value,
                );

                if (operand.condition) {
                    this.renderInto(group, operand.condition);
                }

                groups.merge(group, 'and');
            });

            scope.merge(groups, 'or');
        } else {
            scope.whereRaw(`${scope.buildField(table.valueColumn || 'value')} is not null`);
        }

        const [where, params] = scope.getQueryAndParameters();

        return [`exists (select 1 from ${from} where ${where})`, params];
    }

    /**
     * Interpret a key-value table condition into `adapter` by the plan
     * rules (complement law). It is server-authored (a partition or a
     * type tag), never client input, so it compares case-sensitively
     * whatever the execute's `caseSensitive`: a `lower()` would keep the
     * side table's `(kind, name, fk)` key from serving the correlation.
     */
    protected renderInto(adapter: IFiltersAdapter, condition: ICondition) : void {
        new FiltersVisitor(adapter, { ...this.options, caseSensitive: true }).visitFilters(condition);
    }

    protected encodeKeyValue(resolved: KeyValueResolved<SqlKeyValueSourceBase>, field: string, value: unknown) : KeyValueOperand {
        const operand = resolved.source.encode(value, resolved.name);

        if (typeof operand === 'undefined') {
            throw AdapterError.keyValueInvalid(field);
        }

        return operand;
    }

    /**
     * Refuse an operator the key-value rendering has no form for
     * (ranges, the like family, regex, mod, size, elemMatch).
     */
    protected refuseKeyValue(field: string, operator: string) : void {
        if (this.resolveKeyValue(field)) {
            throw AdapterError.operatorUnsupported(operator, field);
        }
    }

    // -----------------------------------------------------------

    protected whereLike(
        field: string,
        pattern: string,
        negated: boolean,
        ignoreCase = false,
    ) : IFiltersAdapter {
        const fieldBuilt = this.adapter.buildField(field);
        const placeholder = this.adapter.buildParamPlaceholder();

        const caseFoldLike = this.adapter.caseFoldLike ?
            this.adapter.caseFoldLike.bind(this.adapter) :
            this.adapter.caseFold.bind(this.adapter);

        const foldable = this.isCaseFoldableField(field);
        const fieldText = foldable ? fieldBuilt : this.adapter.castText?.(fieldBuilt, `${this.adapter.getFieldPrefix()}${field}`) ?? fieldBuilt;
        const fold = ignoreCase && foldable;
        const operand = fold ? caseFoldLike(fieldText) : fieldText;
        const operandPlaceholder = fold ? caseFoldLike(placeholder) : placeholder;

        const condition = `${operand} ${negated ? 'not ' : ''}like ${operandPlaceholder} escape '${LIKE_ESCAPE_CHARACTER}'`;

        if (negated) {
            return this.whereComplement(fieldBuilt, condition, pattern);
        }

        return this.adapter.whereRaw(condition, pattern);
    }

    /**
     * Render a negated condition null-inclusively. Negated operators
     * are exact complements of their positive twins (complement
     * law), but the bare SQL negation follows three-valued logic
     * and drops NULL rows.
     */
    protected whereComplement(field: string, sql: string, ...values: unknown[]) : IFiltersAdapter {
        return this.adapter.whereRaw(`(${sql} or ${field} is null)`, ...values);
    }

    /**
     * The adapter-side capability veto on the fold policy: backends
     * with column metadata exempt non-string columns.
     */
    protected isCaseFoldableField(field: string) : boolean {
        return this.adapter.isCaseFoldable(`${this.adapter.getFieldPrefix()}${field}`);
    }

    /**
     * Hand an equality or ordering operand to the adapter so a backend
     * that knows the column's type can bind it in that column's own
     * form. Patterns and modulo operands deliberately skip this: they
     * are not values of the column's domain.
     */
    protected bindValue(field: string, value: unknown) : unknown {
        return this.adapter.bindValue(`${this.adapter.getFieldPrefix()}${field}`, value);
    }
}
