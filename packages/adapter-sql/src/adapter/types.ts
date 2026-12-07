/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IQuery,
    KeyResolverMap,
    Schema,
    SchemaRegistry,
} from '@rapiq/core';
import type { IFieldsAdapter } from './fields';
import type { IFiltersAdapter } from './filters';
import type { IPaginationAdapter } from './pagination';
import type { SqlKeyResolver, SqlLoadStatement } from './keys';
import type { IRelationsAdapter } from './relations';
import type { ISortsAdapter } from './sort';

import type { DialectOptions } from '../dialect';
import type { RelationAliasFn } from '../helpers';

/**
 * Options for a single {@link IRootAdapter.execute} call.
 */
export type ExecuteOptions<RESOLVER = SqlKeyResolver> = {
    /**
     * Reset the accumulated state before walking the query.
     *
     * `true` (default) makes execute() self-contained and re-runnable;
     * pass `false` to accumulate across multiple execute() calls. A read
     * accumulating continues the previous one with its key resolvers
     * and its schema: its own `keyResolvers` add to them, so the keys the
     * earlier reads claimed stay claimed.
     */
    clear?: boolean,

    /**
     * Field keys whose equality (eq/ne/in/nin) and anchored
     * (startsWith/endsWith/contains) comparisons stay
     * case-sensitive instead of the case-insensitive default, e.g.
     * identifier or token columns; `true` opts every field out.
     * Typically forwarded from a schema's `filters.caseSensitive`
     * list.
     */
    caseSensitive?: string[] | boolean,

    /**
     * Key resolvers of this read by the name of the schema whose records
     * they serve, added after the adapter's own (`keyResolvers`; a list
     * registered by both counts once). They serve this read only.
     */
    keyResolvers?: KeyResolverMap<RESOLVER>,
};

/**
 * Shared contract for the per-parameter sub-adapters that accumulate
 * clause state while a query is walked, then flush it on {@link execute}.
 */
export interface ISubAdapter {
    execute() : void;
    clear() : void;
}

/**
 * Root adapter contract: walks a rapiq {@link IQuery} into the sub-adapters
 * and emits the backend result — SQL fragments, or the echo of a mutated
 * backend query object.
 */
export interface IRootAdapter<
    OUTPUT = unknown,
> {
    relations : IRelationsAdapter;

    fields : IFieldsAdapter;

    filters : IFiltersAdapter;

    pagination : IPaginationAdapter;

    sorts : ISortsAdapter;

    /**
     * @deprecated use {@link IRootAdapter.sorts}. Removed in 3.0.
     */
    sort? : ISortsAdapter;

    /**
     * Walk `query` into the sub-adapters and emit the backend result.
     *
     * @param query   the parsed rapiq query (AST) to consume.
     * @param options per-call options ({@link ExecuteOptions}).
     */
    execute(query: IQuery, options?: ExecuteOptions): OUTPUT;

    clear() : void;
}

/**
 * Clause fragments accumulated from a Query walk.
 * Statement assembly (FROM/JOIN conditions) is owned by the caller,
 * which knows the table layout — rapiq only knows relation names.
 */
export type SqlFragments = {
    /**
     * Escaped selection columns, e.g. ['"user"."id"', '"realm"."name"'].
     */
    columns: string[],
    /**
     * Joined WHERE condition ('' when no filters apply).
     */
    where: string,
    /**
     * Bound parameters for `where`.
     */
    params: unknown[],
    /**
     * Escaped ORDER BY entries, e.g. ['"user"."age" DESC'].
     */
    orderBy: string[],
    limit: number | undefined,
    offset: number | undefined,
    /**
     * Canonical relation paths to join (parents included),
     * e.g. ['items', 'items.realm'].
     */
    relations: string[],
    /**
     * Canonical relation paths the records hydrate (a subset of
     * `relations`): the query's includes, and every relation a field
     * names itself (`fields: ['user']`, read whole whatever else the
     * fieldset picks of it). A path without a column of its own in
     * `columns` reads every column.
     */
    includes: string[],
    /**
     * Follow-up reads the key resolvers need for the selected keys;
     * present only when the adapter or the read has `keyResolvers`. The
     * caller runs each `fetch(referenceIds(records))`, else runs its
     * `build(referenceIds(records))`, and hands the rows to its
     * `merge(records, rows)`.
     */
    loads?: SqlLoadStatement[],
};

/**
 * Clause fragments of a grouped query (`Adapter.executeGrouped`).
 * `columns` are the aliased output expressions and `orderBy` targets
 * those aliases; the caller assembles
 * `select <columns> from ... where <where> group by <groupBy> order by <orderBy>`.
 */
export type GroupedSqlFragments = SqlFragments & {
    /**
     * Group expressions repeated verbatim for GROUP BY; [] for an
     * aggregates-only query, which yields one row.
     */
    groupBy: string[],
};

export type AdapterOptions = DialectOptions & {
    rootAlias?: string,

    /**
     * Derive the join alias for a relation path
     * (default: length-prefixed segments, e.g. `role.realm` ->
     * `r4_role_5_realm`).
     */
    relationAlias?: RelationAliasFn,

    /**
     * Serve keys that are no columns of the record (`keyTableResolver()`
     * for `(name, value)` rows of a side table), by the name of the
     * schema whose records they serve (`defineKeyResolvers()`): a filter
     * on a claimed key renders the resolver's fragment, a selected one is
     * read through `SqlFragments.loads`, a sort, group or aggregate on
     * one is refused. Two resolvers claiming one key are a configuration
     * fault.
     */
    keyResolvers?: KeyResolverMap<SqlKeyResolver>,

    /**
     * The schema of the root records: a name in `registry`, or a schema
     * object (registered or not). Key resolvers read the schema of the
     * records at each relation path from it (`SchemaRegistry.resolve()`):
     * the schema declares its own resolvers, and its name selects those of
     * `keyResolvers`. A read with key resolvers but no `schema` is refused
     * as a whole (`featureUnsupported('key-resolver:schema')`).
     */
    schema?: Schema<any> | string,

    /**
     * The registry the schemas of their related records resolve
     * through; without it only the root has a schema.
     */
    registry?: SchemaRegistry,
};
