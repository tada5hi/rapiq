/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueLeafOperand, KeyValueLoad, KeyValueSource } from '@rapiq/adapter-kit';
import {
    BaseKeyValueResolver,
    planKeyValueLeaf,
    refuseKeyValueOverlap,
    renderKeyValueLeaf,
} from '@rapiq/adapter-kit';
import type {
    ConditionPlan,
    ICondition,
    IKeyResolver,
    KeyProjection,
    ObjectLiteral,
    SchemaKey,
} from '@rapiq/core';
import { AdapterError, assertKeyMountOverlap, isObject } from '@rapiq/core';
import { FiltersVisitor } from '../../visitor';
import type { FiltersBaseAdapter } from '../filters';
import type { SqlKeyContext, SqlKeyFragment } from '../keys';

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
     * The escaped name of the table.
     */
    protected abstract tableName(context: CONTEXT): string;

    /**
     * The property of the records at the context's path the foreign key
     * references.
     */
    protected abstract referenceOf(context: CONTEXT): string;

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
    protected applyRowConditions(_rows: FiltersBaseAdapter, _alias: string, _context: CONTEXT) : void {
        // plain SQL tables carry no row conditions of their own.
    }

    protected referenceOfRow(row: ObjectLiteral) : unknown {
        return row[this.foreignKey];
    }

    // -----------------------------------------------------------

    /**
     * Refuse, when the adapter is constructed, a resolver serving a name
     * another key table resolver of its schema serves
     * (`featureUnsupported('key-value:overlap')`). Other resolvers are
     * not inspected: two of them claiming one key are refused when it is
     * read, and so is a name the records store themselves.
     */
    validate(resolvers: readonly IKeyResolver<CONTEXT, any, any, any>[], _context?: CONTEXT) : void {
        assertKeyMountOverlap([
            this.source.mount,
            ...resolvers
                .filter((other) => other !== this && isKeyTableResolver(other))
                .map((other) => (other as BaseKeyTableResolver<any, any, any>).source.mount),
        ], refuseKeyValueOverlap);
    }

    /**
     * Render a filter leaf on a served key (`planKeyValueLeaf()`) as
     * correlated `exists` subqueries. An `exists` is never UNKNOWN, so
     * each negated form is the exact complement of its positive twin by
     * construction. A null check tests for a row with a non-null value: a
     * row whose value is NULL mounts as null, so it is null to the filter
     * as well. A leaf the rows cannot express (a range, the like family,
     * regex, mod, size, elemMatch) is refused with `operatorUnsupported`.
     */
    filter(key: SchemaKey, plan: ConditionPlan, context: CONTEXT) : SqlKeyFragment {
        const leaf = planKeyValueLeaf(this.source, key, plan);

        return renderKeyValueLeaf<SqlKeyFragment>(leaf, {
            exists: (operands, negated) => {
                const [sql, params] = this.buildExists(leaf.stored, context, operands);

                return [negated ? `not ${sql}` : sql, params];
            },
            and: ([left, leftParams], [right, rightParams]) => [`(${left} and ${right})`, [...leftParams, ...rightParams]],
            or: ([left, leftParams], [right, rightParams]) => [`(${left} or ${right})`, [...leftParams, ...rightParams]],
        });
    }

    /**
     * Render `exists (select 1 from <table> <kv> where <kv>.<fk> =
     * <parent>.<reference> [and <row conditions>] [and <condition>] and
     * <kv>.<key> = ? [and (<operands>) | and <kv>.<value> is not null])`.
     * The parent is the root alias at the root (refused without one:
     * `filters:key-value-without-root-alias`), else the alias of the
     * context's relation path, which is registered as a join. An operand with
     * `fold` compares its value case-insensitively. Without operands it
     * is the presence check of a null filter, so it requires a non-null
     * value.
     *
     * @internal
     */
    protected buildExists(
        stored: string,
        context: CONTEXT,
        operands?: KeyValueLeafOperand[],
    ) : SqlKeyFragment {
        const {
            filters,
            escapeField,
            path,
        } = context;
        const parentAlias = filters.buildRecordAlias(path);

        if (typeof parentAlias === 'undefined') {
            // an unqualified reference would bind to the table's own
            // column inside the subquery.
            throw AdapterError.featureUnsupported('filters:key-value-without-root-alias');
        }

        const alias = `${parentAlias}_kv${filters.nextAliasIndex()}`;
        const rows = this.createRowFilters(filters, alias, context);
        const reference = filters.resolveFieldName(this.referenceOf(context), path || undefined);

        rows.whereRaw(`${rows.buildField(this.foreignKey)} = ${escapeField(parentAlias)}.${escapeField(reference)}`);

        this.applyRowConditions(rows, escapeField(alias), context);

        if (this.source.condition) {
            this.renderInto(rows, this.source.condition);
        }

        rows.where(this.source.keyColumn, '=', stored);

        if (operands && operands.length > 0) {
            // an operand compares the filter column; the null check
            // below reads the value column, as a load does.
            const filterColumn = rows.buildField(this.source.filterColumn);
            const groups = rows.child();

            operands.forEach((operand) => {
                const group = groups.child();
                const placeholder = group.buildParamPlaceholder();

                group.whereRaw(
                    operand.fold ?
                        `${group.caseFold(filterColumn)} = ${group.caseFold(placeholder)}` :
                        `${filterColumn} = ${placeholder}`,
                    operand.value,
                );

                if (operand.condition) {
                    this.renderInto(group, operand.condition);
                }

                groups.merge(group, 'and');
            });

            rows.merge(groups, 'or');

            // a row whose value is null reads as null, whatever its
            // filter column holds (a stale or derived digest).
            if (this.source.filterColumn !== this.source.valueColumn) {
                rows.whereRaw(`${rows.buildField(this.source.valueColumn)} is not null`);
            }
        } else {
            rows.whereRaw(`${rows.buildField(this.source.valueColumn)} is not null`);
        }

        const [where, params] = rows.getQueryAndParameters();

        return [`exists (select 1 from ${this.tableName(context)} ${escapeField(alias)} where ${where})`, params];
    }

    /**
     * Restrict the rows a load reads, rendered into `rows` (fields are
     * columns of the table): the source's `condition` (case-sensitively,
     * by the plan rules of a filter), then `<keyColumn> in (<names>)` for
     * a read of named keys. A read of every row is never narrowed by its
     * excluded names or its name suffix condition: under a
     * case-insensitive collation or `LIKE` a negation would drop a case
     * variant (`SALARY`, `APP.secret`) the mount and the consumer's
     * post-fetch pass keep. The mount takes only the exact names and
     * subtracts the excluded. The backend adds the parent restriction.
     */
    protected whereRows(rows: FiltersBaseAdapter, projection: KeyProjection) : void {
        if (this.source.condition) {
            this.renderInto(rows, this.source.condition);
        }

        if (projection.names) {
            rows.whereRaw(
                `${rows.buildField(this.source.keyColumn)} in (${rows.buildParamsPlaceholders(projection.names).join(', ')})`,
                ...projection.names,
            );
        }
    }

    /**
     * A child of `adapter` for conditions on the rows of the table: its
     * fields are columns of the table, qualified by `alias` (bare
     * without one), and its placeholders continue those of `adapter`.
     */
    protected createRowFilters(adapter: FiltersBaseAdapter, alias: string | undefined, context: CONTEXT) : FiltersBaseAdapter {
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
}
