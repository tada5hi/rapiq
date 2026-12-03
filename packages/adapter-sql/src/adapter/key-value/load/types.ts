/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import type { KeyValueSelection } from '../registry';
import type { KeyValueTable, KeyValueTableBase } from '../table';

/**
 * One follow-up read of a key-value table for a page of records
 * (`SqlFragments.loads`). The caller runs `build(ids)` with the parent
 * ids of the fetched records and hands the rows to `merge`.
 */
export type KeyValueLoad = {
    /**
     * The stored names to load; undefined loads every row under the
     * table's `condition`.
     */
    names: string[] | undefined,
    build(parentIds: unknown[]): { sql: string, params: unknown[] },
    /**
     * Mount the decoded rows onto `records` (a requested flat name
     * without a row mounts `null`; a nested map leaves it absent).
     * The last merge of an execute()'s loads, in whatever order they
     * run, drops the parent keys the adapter appended to the
     * selection only for the loads; until then the records keep them
     * for the next `build`.
     *
     * A whole-map read of a keyed relation (`names` undefined) first runs
     * the loaded names through the relation's key gate
     * (`Relation.validateKeys`) and mounts only the kept ones. The merge
     * then answers with a Promise when the gate does, and must be awaited
     * before the records are read; otherwise it completes synchronously.
     */
    merge(records: ObjectLiteral[], rows: ObjectLiteral[]): void | Promise<void>,
};

/**
 * The adapter's wiring of one key-value load.
 *
 * @internal
 */
export type KeyValueLoadContext = {
    escapeField: (input: string) => string,
    paramPlaceholder: (index: number) => string,
    /**
     * Render a key-value table condition on the table's bare columns,
     * its placeholders numbered after the first `offset`.
     */
    renderCondition: (table: KeyValueTable, condition: ICondition, offset: number) => [string, unknown[]],
    /**
     * The parent-key state shared by the loads of one execute().
     */
    parents: KeyValueLoadParents,
};

/**
 * The parent keys the loads of one execute() share.
 *
 * @internal
 */
export type KeyValueLoadParents = {
    /**
     * Parent keys appended to the selection for the loads only; the
     * last merge removes them from each record.
     */
    appended: string[],
    /**
     * Loads that have not merged yet.
     */
    pending: number,
    /**
     * Parent keys already removed from a record: a repeated merge
     * still finds a record's parent after the key was dropped.
     */
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
};

/**
 * The key-value loads one execute() picked from the requested fields.
 *
 * @experimental
 */
export type KeyValueLoadPlan<T extends KeyValueTableBase = KeyValueTableBase> = {
    /**
     * A name served as a root property (a flat mount) was explicitly
     * included. Without one, flat loads read the declared names minus
     * the excluded next to every column. A key of a nested mount
     * (`<relation>.<key>`) never counts: it does not narrow the root.
     */
    includes: boolean,
    items: {
        selection: KeyValueSelection<T>,
        /**
         * The root property the load correlates on (`parentKey`,
         * default `id`).
         */
        parentKey: string,
        /**
         * The parent key column was appended to the selection only for
         * this load and is removed from each record after the merge.
         */
        appended: boolean,
    }[],
};
