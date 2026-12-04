/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    KeyLoaded,
    KeyValueLoad,
    KeyValueOperand,
    KeyValueSelection,
    KeyValueSource,
} from '@rapiq/adapter-kit';
import {
    BaseKeyValueResolver,
    assertKeyValueNames,
    assertKeyValueOverlap,
    selectKeyValueReads,
} from '@rapiq/adapter-kit';
import type {
    ComparePlan,
    ConditionPlan,
    ICondition,
    IKeyResolver,
    KeyLoadRequest,
    MaybeAsync,
    NullCheckPlan,
    ObjectLiteral,
    OneOfPlan,
    ScopedKey,
} from '@rapiq/core';
import { AdapterError, isObject, isPromiseLike } from '@rapiq/core';
import { FiltersVisitor } from '../../visitor';
import type { FiltersBaseAdapter } from '../filters';
import type { SqlKeyContext, SqlKeyFragment } from '../keys';
import { attachKeyValueGate, narrowKeyValueSelection } from './legacy';
import type { KeyValueRelationRead, KeyValueRelationSelection } from './types';

const LEAF_OPERATORS : Partial<Record<ConditionPlan['kind'], string>> = {
    'mod': 'mod',
    'size': 'size',
    'elem-match': 'elemMatch',
};

const MATCH_OPERATORS : Record<string, string> = {
    starts: 'startsWith',
    ends: 'endsWith',
    contains: 'contains',
    regex: 'regex',
};

/**
 * The brand of a key table resolver, shared by every copy of the
 * package.
 */
const KEY_TABLE_RESOLVER = Symbol.for('@rapiq/adapter-sql/key-table-resolver');

/**
 * Whether `input` is a key table resolver (`BaseKeyTableResolver`), of
 * this or another copy of the package.
 */
export function isKeyTableResolver(input: unknown) : input is BaseKeyTableResolver<any, any, any> {
    return isObject(input) && (input as Record<symbol, unknown>)[KEY_TABLE_RESOLVER] === true;
}

/**
 * The SQL half of a key resolver over a table of `(name, value)` rows: a
 * filter leaf on a served key renders as a correlated `exists` over the
 * table, a load restricts the rows of a statement the backend runs. A
 * backend names the table, its columns and the extra row conditions it
 * applies, and builds the loads.
 */
export abstract class BaseKeyTableResolver<
    CONTEXT extends SqlKeyContext = SqlKeyContext,
    LOAD extends KeyValueLoad = KeyValueLoad,
    ROW extends ObjectLiteral = ObjectLiteral,
> extends BaseKeyValueResolver<CONTEXT, SqlKeyFragment, LOAD, ROW> {
    readonly [KEY_TABLE_RESOLVER] = true;

    readonly foreignKey: string;

    protected constructor(source: KeyValueSource<ROW>, foreignKey: string) {
        super(source);

        this.foreignKey = foreignKey;
    }

    // -----------------------------------------------------------

    /**
     * The owners whose records the rows hang off, compared across the
     * key table resolvers of an adapter: two serving one name of one
     * owner overlap.
     */
    protected abstract ownersOf(context: CONTEXT): unknown[];

    /**
     * The names an owner stores itself (its columns and relations), none
     * of which the resolver may serve. Plain SQL knows none.
     */
    protected ownedNames(_owner: unknown, _context: CONTEXT) : string[] {
        return [];
    }

    /**
     * The escaped name of the table.
     */
    protected abstract tableName(context: CONTEXT): string;

    /**
     * The property of the records of `scope` the foreign key references.
     */
    protected abstract parentKeyOf(scope: string, context: CONTEXT): string;

    /**
     * The database column a column property of the table names. Plain
     * SQL names columns directly; a backend with metadata maps the
     * property.
     */
    protected column(name: string, _context: CONTEXT) : string {
        return name;
    }

    /**
     * Backend data about the table, read by the hooks of the filters
     * adapter its conditions render into (an entity metadata, say).
     */
    protected tableTarget(_context: CONTEXT) : unknown {
        return undefined;
    }

    /**
     * Add the backend's own conditions on a row of the table inside the
     * `exists` (`alias`: the escaped alias of the row), e.g. a
     * soft-delete check.
     */
    protected applyRowConditions(_scope: FiltersBaseAdapter, _alias: string, _context: CONTEXT) : void {
        // plain SQL tables carry no row conditions of their own.
    }

    protected parentOfRow(row: ObjectLiteral) : unknown {
        return row[this.foreignKey];
    }

    // -----------------------------------------------------------

    /**
     * Refuse, when the adapter is constructed, a resolver serving a name
     * another key table resolver of the adapter serves for one owner, or
     * a name (or a prefix named like a name) its owner stores itself
     * (`featureUnsupported('key-value:overlap')`). Other resolvers are
     * not inspected: two of them claiming one key are refused when it is
     * read.
     */
    validate(resolvers: readonly IKeyResolver<CONTEXT, any, any, any>[], context: CONTEXT) : void {
        const owners = this.ownersOf(context);

        for (const other of resolvers) {
            if (other === this || !isKeyTableResolver(other)) {
                continue;
            }

            assertKeyValueOverlap([
                { mount: this.source.mount, owners },
                { mount: other.source.mount, owners: other.ownersOf(context) },
            ]);
        }

        for (const owner of owners) {
            assertKeyValueNames(this.source.mount, this.ownedNames(owner, context));
        }
    }

    /**
     * The loads of a record read (`selectKeyValueReads()`). The whole
     * read of an included key-value relation keeps that relation's
     * deferred check for the mount.
     */
    override load(request: KeyLoadRequest, context: CONTEXT) : LOAD[] {
        const selections = selectKeyValueReads(
            this.source.mount,
            request,
            (scope) => this.serves(scope, context),
        ).map((selection) => attachKeyValueGate(
            selection,
            this.source.mount.prefix,
            request.keys as KeyValueRelationRead[],
        ));

        return this.buildLoads(selections, context);
    }

    /**
     * Mount the rows of a load. The whole read of an included key-value
     * relation first narrows to the keys the relation's deferred check
     * keeps: a Promise when that check answers with one.
     */
    override mount(entities: ObjectLiteral[], loaded: KeyLoaded<LOAD>) : MaybeAsync<void> {
        const { keyColumn } = this.source;
        const narrowed = narrowKeyValueSelection(
            loaded.load.selection as KeyValueRelationSelection,
            loaded.rows,
            (row) => row[keyColumn],
        );

        const apply = (selection: KeyValueSelection) => super.mount(entities, {
            ...loaded,
            load: { ...loaded.load, selection },
        });

        if (isPromiseLike<KeyValueSelection>(narrowed)) {
            return Promise.resolve(narrowed).then(apply);
        }

        return apply(narrowed);
    }

    // -----------------------------------------------------------

    /**
     * Render a filter leaf on a served key as correlated `exists`
     * subqueries. An `exists` is never UNKNOWN, so each negated form is
     * the exact complement of its positive twin by construction. A null
     * check tests for a row with a non-null value: a row whose value is
     * NULL mounts as null, so it is null to the filter as well. A leaf
     * the rows cannot express (a range, the like family, regex, mod,
     * size, elemMatch) is refused with `operatorUnsupported`.
     */
    filter(key: ScopedKey, plan: ConditionPlan, context: CONTEXT) : SqlKeyFragment {
        const field = 'field' in plan ? plan.field : key.name;

        if (plan.kind === 'null-check' || plan.kind === 'compare' || plan.kind === 'one-of') {
            const stored = this.source.mount.resolve(key.name);

            // the prefix itself names the whole map, no single row.
            if (typeof stored === 'undefined') {
                throw AdapterError.featureUnsupported('filters:key-value-prefix');
            }

            return this.renderLeaf(plan, field, key, stored, context);
        }

        if (plan.kind === 'match') {
            throw AdapterError.operatorUnsupported(MATCH_OPERATORS[plan.pattern.mode] || plan.pattern.mode, field);
        }

        throw AdapterError.operatorUnsupported(LEAF_OPERATORS[plan.kind] || plan.kind, field);
    }

    /**
     * The fragment of a null check, an equality or a set membership on
     * a served name.
     *
     * @internal
     */
    protected renderLeaf(
        plan: NullCheckPlan | ComparePlan | OneOfPlan,
        field: string,
        key: ScopedKey,
        stored: string,
        context: CONTEXT,
    ) : SqlKeyFragment {
        if (plan.kind === 'null-check') {
            const [sql, params] = this.buildExists(key, stored, context);

            return [plan.negated ? sql : `not ${sql}`, params];
        }

        if (plan.kind === 'compare') {
            if (plan.op !== 'eq') {
                throw AdapterError.operatorUnsupported(plan.op, plan.field);
            }

            const [sql, params] = this.buildExists(
                key,
                stored,
                context,
                [this.encode(stored, field, plan.value)],
                [plan.caseFold && typeof plan.value === 'string'],
            );

            return [plan.negated ? `not ${sql}` : sql, params];
        }

        // fold per operand: only an original string is compared
        // case-insensitively; a custom encode may turn `true` into
        // 'TRUE', which must still match exactly.
        const [sql, params] = this.buildExists(
            key,
            stored,
            context,
            plan.values.map((value) => this.encode(stored, field, value)),
            plan.values.map((value) => plan.caseFold && typeof value === 'string'),
        );

        if (!plan.includesNull) {
            return [plan.negated ? `not ${sql}` : sql, params];
        }

        const [nullSql, nullParams] = this.buildExists(key, stored, context);

        return [
            plan.negated ?
                `(not ${sql} and ${nullSql})` :
                `(${sql} or not ${nullSql})`,
            [...params, ...nullParams],
        ];
    }

    /**
     * Render `exists (select 1 from <table> <kv> where <kv>.<fk> =
     * <parent>.<parentKey> [and <row conditions>] [and <condition>] and
     * <kv>.<key> = ? [and (<operands>) | and <kv>.<value> is not null])`.
     * The parent is the root alias at the root (refused without one:
     * `filters:key-value-without-root-alias`), else the alias of the
     * relation path, which is registered as a join. `fold[i]` case-folds
     * the i-th operand's value comparison. Without operands it is the
     * presence check of a null filter, so it requires a non-null value.
     *
     * @internal
     */
    protected buildExists(
        key: ScopedKey,
        stored: string,
        context: CONTEXT,
        operands?: KeyValueOperand[],
        fold: boolean[] = [],
    ) : SqlKeyFragment {
        const { filters, escapeField } = context;
        const parentAlias = filters.buildRecordAlias(key.scope);

        if (typeof parentAlias === 'undefined') {
            // an unqualified parent key would bind to the table's own
            // column inside the subquery.
            throw AdapterError.featureUnsupported('filters:key-value-without-root-alias');
        }

        const alias = `${parentAlias}_kv${filters.nextAliasIndex()}`;
        const scope = this.createScope(filters, alias, context);
        const parentKey = filters.resolveFieldName(this.parentKeyOf(key.scope, context), key.scope || undefined);

        scope.whereRaw(`${scope.buildField(this.foreignKey)} = ${escapeField(parentAlias)}.${escapeField(parentKey)}`);

        this.applyRowConditions(scope, escapeField(alias), context);

        if (this.source.condition) {
            this.renderInto(scope, this.source.condition);
        }

        scope.where(this.source.keyColumn, '=', stored);

        if (operands && operands.length > 0) {
            const valueColumn = scope.buildField(this.source.valueColumn);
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
            scope.whereRaw(`${scope.buildField(this.source.valueColumn)} is not null`);
        }

        const [where, params] = scope.getQueryAndParameters();

        return [`exists (select 1 from ${this.tableName(context)} ${escapeField(alias)} where ${where})`, params];
    }

    /**
     * Restrict the rows a load reads, rendered into `scope` (fields are
     * columns of the table): the source's `condition` (case-sensitively,
     * by the plan rules of a filter), then `<keyColumn> in (<names>)` for
     * a read of named keys. A read of every row is never narrowed by its
     * excluded names or its name suffix condition: under a
     * case-insensitive collation or `LIKE` a negation would drop a case
     * variant (`SALARY`, `APP.secret`) the mount and the consumer's
     * post-fetch pass keep. The mount takes only the exact names and
     * subtracts the excluded. The backend adds the parent restriction.
     */
    protected whereRows(scope: FiltersBaseAdapter, selection: KeyValueSelection) : void {
        if (this.source.condition) {
            this.renderInto(scope, this.source.condition);
        }

        if (selection.names) {
            scope.whereRaw(
                `${scope.buildField(this.source.keyColumn)} in (${scope.buildParamsPlaceholders(selection.names).join(', ')})`,
                ...selection.names,
            );
        }
    }

    /**
     * A child of `adapter` scoped to the table: its fields are columns of
     * the table, qualified by `alias` (bare without one), and its
     * placeholders continue those of `adapter`.
     */
    protected createScope(adapter: FiltersBaseAdapter, alias: string | undefined, context: CONTEXT) : FiltersBaseAdapter {
        const { escapeField } = context;

        return adapter.createForeignChild({
            build: (name) => {
                const column = escapeField(this.column(name, context));

                return alias ? `${escapeField(alias)}.${column}` : column;
            },
            target: this.tableTarget(context),
        });
    }

    /**
     * Interpret a server-authored condition on the rows into `adapter` by
     * the plan rules (complement law). It is never client input, so it
     * compares case-sensitively whatever the execute's `caseSensitive`:
     * a `lower()` would keep the table's `(kind, name, fk)` key from
     * serving the correlation.
     *
     * @internal
     */
    protected renderInto(adapter: FiltersBaseAdapter, condition: ICondition) : void {
        new FiltersVisitor(adapter, { caseSensitive: true }).visitFilters(condition);
    }

    /**
     * Encode a filter operand for the stored name `stored`; refused with
     * `keyValueInvalid` (a client error) when the source cannot store it.
     *
     * @internal
     */
    protected encode(stored: string, field: string, value: unknown) : KeyValueOperand {
        const operand = this.source.encode(value, stored);

        if (typeof operand === 'undefined') {
            throw AdapterError.keyValueInvalid(field);
        }

        return operand;
    }
}
