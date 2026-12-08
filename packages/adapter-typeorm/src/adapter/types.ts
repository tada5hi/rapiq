/*
 * Copyright (c) 2025.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type {
    KeyResolverMap,
    ObjectLiteral,
    Schema,
    SchemaRegistry,
} from '@rapiq/core';
import type { RelationsAdapterBaseOptions } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
import type { TypeormKeyResolver } from './keys';




export type RelationsAdapterJoinType = 'left' | 'inner';

/**
 * How much of a hydrated relation is selected.
 *
 * - `'full'` (default): the whole subtree — every column of the joined
 *   relation is selected (`leftJoinAndSelect`), matching the
 *   `@rapiq/adapter-memory` projection contract.
 * - `'key'`: only the relation's primary key column(s) — a plain
 *   `leftJoin` plus `addSelect(<alias>.<pk>)`, so the relation object is
 *   hydrated **id-only**. Use this to keep an `include`d relation defined
 *   under `GROUP BY <root>.id` on strict dialects (postgres), where the
 *   full subtree's non-grouped columns are rejected. Such a relation is
 *   never read whole: its key resolvers load only the keys the fieldset
 *   names (`user.locale`), like a narrowed relation, never every name
 *   they serve.
 */
export type RelationsAdapterHydrationMode = 'full' | 'key';

export type RelationsAdapterOptions = RelationsAdapterBaseOptions & {
    /**
     * Join strategy for relations.
     * Defaults to 'left' so records with absent relations are kept
     * (matches typeorm-extension's leftJoinAndSelect behavior).
     */
    joinType?: RelationsAdapterJoinType,

    /**
     * Select granularity for relations the adapter hydrates (both
     * `include`d relations and, with `joinAndSelect`, every joined one).
     * Defaults to `'full'` (whole subtree). Set to `'key'` to select only
     * the primary key so a hydrated relation survives `GROUP BY <root>.id`
     * on strict dialects — see {@link RelationsAdapterHydrationMode}.
     */
    hydrationMode?: RelationsAdapterHydrationMode,

    /**
     * Invoked for every join this adapter applies (skipped joins,
     * e.g. pre-existing ones, do not trigger it). Useful to extend
     * the query per join, e.g. `queryBuilder.addGroupBy(`${alias}.id`)`.
     */
    onJoin?: (path: string, alias: string, queryBuilder: SelectQueryBuilder<any>) => void,
};

export type TypeormAdapterOptions = {
    /**
     * The query builder to apply the parsed query to.
     */
    queryBuilder: SelectQueryBuilder<any>,
    relations?: RelationsAdapterOptions,
    /**
     * Serve keys that are no columns of the entity (`keyTableResolver()`
     * for `(name, value)` rows of another entity), by the name of the
     * schema whose records they serve (`defineKeyResolvers()`), on every
     * entity of that schema a query reaches: a filter on a claimed key
     * renders the resolver's fragment (a correlated `exists`), a
     * selected one is loaded by `hydrate`, a sort, group or aggregate on
     * one is refused. Two key table resolvers serving one name of one
     * schema are refused at construction, a resolver claiming a column
     * or a relation of the entity when the key is read.
     */
    keyResolvers?: KeyResolverMap<TypeormKeyResolver>,

    /**
     * The schema of the builder's root entity: a name in `registry`, or a schema
     * object (registered or not). Key resolvers read the schema of the
     * records at each relation path from it (`SchemaRegistry.resolve()`):
     * the schema declares its own resolvers, and its name selects those of
     * `keyResolvers`. A read with key resolvers but no `schema` is refused
     * as a whole (`featureUnsupported('key-resolver:schema')`).
     */
    schema?: Schema<any> | string,

    /**
     * The registry the schemas of its related records resolve
     * through; without it only the root has a schema.
     */
    registry?: SchemaRegistry,
};

export type TypeormAdapterOutput = {
    /**
     * The pagination actually applied to the query builder,
     * e.g. for the response meta block.
     */
    pagination: {
        limit: number | undefined,
        offset: number | undefined,
    },
    /**
     * Load the claimed keys of the fetched entities and mount them: one
     * read per load (`TypeormKeyLoad.fetch`; a query on the bound
     * builder's connection and query runner for a key table), for the
     * root entities and the entities of each joined relation the
     * resolvers serve, one load after the other. A flat key without a
     * row mounts `null`; a prefix mounts a map per entity, `{}` without
     * rows and a requested key without a row absent. A reference, or a
     * column a load requires, added to the select only for the loads is
     * removed from each entity again, also when a read or a mount fails.
     * A no-op when nothing claimed was requested.
     *
     * @deprecated use `complete(rows)`: it loads the keys and leaves the
     * rows as the client may see them; `hydrate` alone leaves field
     * condition values, internal and operand-only columns on the rows.
     * Removed in v3.
     */
    hydrate: (entities: ObjectLiteral[]) => Promise<void>,
    /**
     * Finish the entities of a fetch of your own in place, as
     * `TypeormAdapter.findMany()` and `findManyAndCount()` do after
     * theirs: load and mount the keys of the key resolvers (a record a
     * `hydrate()` of this output mounted already is not loaded again),
     * apply the field conditions of the query with the read's
     * `caseSensitive` (`redactFieldConditions` of `@rapiq/adapter-memory`:
     * a value a condition denies and every internal field are removed),
     * then remove what the read selected for the server alone: the
     * columns and relations only a field condition reads, and a `select: false` required column added to a level read whole.
     * The entities keep their identity and prototype; respond with them
     * once it resolves. A check of your own that reads such a column (a
     * required column the client may not see, say) runs between the
     * fetch and this call; one on a key a resolver serves reads the rows
     * once this call resolved (a field condition cannot read such a key).
     * Hand it the records the ORM maps, never raw rows: the pass removes
     * properties by their field names. Resolves to nothing: the rows
     * passed are the result.
     */
    complete: (entities: ObjectLiteral[]) => Promise<void>,
};

export type TypeormGroupedOutput = Omit<TypeormAdapterOutput, 'hydrate' | 'complete'> & {
    /**
     * Apply to the builder's `getRawMany()` result: keeps only the
     * query's output keys, in query order, and reads `count` and
     * `sum` values as numbers (pg and mysql return them as strings).
     * There is no group total: `rows.length === limit` means the
     * series may continue on the next page.
     */
    normalize: (rows: ObjectLiteral[]) => ObjectLiteral[],
};
