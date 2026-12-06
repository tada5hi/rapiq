/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { filterKey, planKeyFilters } from '@rapiq/adapter-kit';
import type {
    ComparePlan,
    CompoundPlan,
    ConstantPlan,
    ElemMatchPlan,
    ICondition,
    IFilterVisitor,
    IFiltersVisitor,
    IPlanInterpreter,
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
} from '@rapiq/core';
import type { IFiltersAdapter } from '../adapter';
import { LIKE_ESCAPE_CHARACTER, escapeLikePattern } from '../helpers';
import type { VisitorOptions } from './types';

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
        const { adapter } = this;
        const plan = planKeyFilters(expr, {
            caseSensitive: this.options.caseSensitive,
            ...(adapter.resolveKey && adapter.keyContext ? { resolve: (name: string) => adapter.resolveKey!(name) } : {}),
            context: (path) => (adapter.keyContext ? adapter.keyContext(path) : undefined),
            ...(adapter.isToManyPath ? { isToMany: (path: string) => adapter.isToManyPath!(path) } : {}),
        });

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
        if (this.whereKey(plan)) {
            return this.adapter;
        }

        return this.adapter.whereRaw(
            `${this.adapter.buildField(plan.field)} is ${plan.negated ? 'not ' : ''}null`,
        );
    }

    compare(plan: ComparePlan): IFiltersAdapter {
        if (this.whereKey(plan)) {
            return this.adapter;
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
        if (this.whereKey(plan)) {
            return this.adapter;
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
        if (this.whereKey(plan)) {
            return this.adapter;
        }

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
        if (this.whereKey(plan)) {
            return this.adapter;
        }

        const divisorPlaceholder = this.adapter.buildParamPlaceholder();
        const remainderPlaceholder = this.adapter.buildParamPlaceholder();
        const sql = this.adapter.mod(this.adapter.buildField(plan.field), divisorPlaceholder, remainderPlaceholder);

        return this.adapter.whereRaw(sql, plan.divisor, plan.remainder);
    }

    /**
     * An array-length check needs per-dialect JSON-array support
     * (json_array_length/JSON_LENGTH/cardinality), so `size` stays
     * unsupported on a column; a claimed key is the resolver's to
     * render or refuse.
     */
    size(plan: SizePlan): IFiltersAdapter {
        if (this.whereKey(plan)) {
            return this.adapter;
        }

        throw AdapterError.featureUnsupported('filters:size');
    }

    // no `itself` declaration: a joined relation row is not a scalar
    // column, so SQL has no rendering for the element itself.

    elemMatch(plan: ElemMatchPlan): IFiltersAdapter {
        if (this.whereKey(plan)) {
            return this.adapter;
        }

        const oldPrefix = this.adapter.getFieldPrefix();

        this.adapter.setFieldPrefix(`${oldPrefix}${plan.field}.`);

        try {
            return interpretPlan(plan.condition, this);
        } finally {
            this.adapter.setFieldPrefix(oldPrefix);
        }
    }

    // -----------------------------------------------------------

    /**
     * Hand a leaf on a key a resolver claims to that resolver: its
     * fragment (`IKeyResolver.filter`), a statement and its parameters,
     * is the condition; a condition it answers was planned in its place
     * before (`planKeyFilters()`). An answer that is no fragment is
     * refused (`featureUnsupported('filters:key-resolver-fragment')`).
     * False for a column.
     */
    protected whereKey(
        plan: NullCheckPlan | ComparePlan | OneOfPlan | MatchPlan | ModPlan | SizePlan | ElemMatchPlan,
    ) : boolean {
        const claimed = this.adapter.resolveKey?.(plan.field);

        if (!claimed || !claimed.resolver || !this.adapter.keyContext) {
            return false;
        }

        const [sql, params] = filterKey(
            claimed.resolver,
            claimed.key!,
            plan,
            this.adapter.keyContext(claimed.path),
            claimed.path,
            (input) => Array.isArray(input) && typeof input[0] === 'string' && Array.isArray(input[1]),
        );

        this.adapter.whereRaw(sql, ...params);

        return true;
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
