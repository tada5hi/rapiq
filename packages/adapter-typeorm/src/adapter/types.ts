/*
 * Copyright (c) 2025.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { KeyValidationVerdictRecord, MaybeAsync, ObjectLiteral } from '@rapiq/core';
import type { RelationsAdapterBaseOptions } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
import type { KeyValueTable } from './key-value';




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
 *   full subtree's non-grouped columns are rejected.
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
     * Tables serving undotted root keys from (name, value) rows: a
     * filter on a served key renders as a correlated `exists`, a sort
     * on one is refused. A served key the root entity also stores as a
     * column or relation is refused at construction.
     */
    keyValueTables?: KeyValueTable[],
};

export type TypeormAdapterHydrateOptions = {
    /**
     * Gate for a whole-map read (`include` of a keyed relation without
     * key fields, or any other load of every row of a table): called
     * once per table and `hydrate` call with the loaded names as query
     * keys (`attributes.department` for a nested mount, the bare name
     * for a flat one), it returns the names to keep. The parse-time
     * hooks never see these names, since nobody requested them.
     * Narrowed reads are gated at parse time and skip it.
     *
     * It may answer with the kept keys or, like `fields.validateMany`,
     * with a verdict record: a key is kept only when its verdict is
     * exactly `true`. A condition verdict cannot be honoured on loaded
     * rows, so its key is dropped, as is a key missing from the record.
     */
    validate?: (names: string[]) => MaybeAsync<string[] | KeyValidationVerdictRecord>,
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
     * Load the requested key-value table names for the fetched
     * entities and mount them (a requested name without a row mounts
     * `null`): one query per table, on the bound builder's connection
     * and query runner. A parent key added to the select only for this
     * load is removed from each entity again. A no-op when nothing
     * served was requested. A keyed relation (`nested()` mount) mounts
     * a map per entity: `{}` without rows, a requested key without a
     * row absent. A throwing `validate` propagates; the tables mounted
     * before it stay mounted on the entities.
     */
    hydrate: (entities: ObjectLiteral[], options?: TypeormAdapterHydrateOptions) => Promise<void>,
};

export type TypeormGroupedOutput = Omit<TypeormAdapterOutput, 'hydrate'> & {
    /**
     * Apply to the builder's `getRawMany()` result: keeps only the
     * query's output keys, in query order, and reads `count` and
     * `sum` values as numbers (pg and mysql return them as strings).
     * There is no group total: `rows.length === limit` means the
     * series may continue on the next page.
     */
    normalize: (rows: ObjectLiteral[]) => ObjectLiteral[],
};
