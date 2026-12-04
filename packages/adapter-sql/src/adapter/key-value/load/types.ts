/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import type { IFiltersAdapter } from '../../filters';
import type { KeyValueSelection } from '../registry';
import type { KeyValueTableBase } from '../table';

/**
 * One follow-up read of a key-value table for a page of records
 * (`SqlFragments.keyValueStatements`). The caller runs `build(ids)` with the parent
 * ids of the fetched records and hands the rows to `merge`.
 */
export type KeyValueStatement = {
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
     * A whole-map read of a key-value relation (`names` undefined) first runs
     * the loaded names through the relation's key gate
     * (`Relation.keyValueGate`) and mounts only the kept ones. The merge
     * then answers with a Promise when the gate does, and must be awaited
     * before the records are read; otherwise it completes synchronously.
     */
    merge(records: ObjectLiteral[], rows: ObjectLiteral[]): void | Promise<void>,
};

/**
 * The backend-neutral half of one key-value load: which parents it
 * reads, which rows of the table it restricts to, and how the rows
 * mount. A backend owns only the statement around it: it restricts the
 * foreign key to `parentIds`, renders `where` into a filters adapter
 * whose fields are the table's columns
 * (`FiltersBaseAdapter.createKeyValueTableAdapter`), runs the statement and
 * hands the rows to `merge`. `@rapiq/adapter-sql` wraps it as a
 * `KeyValueStatement` (`SqlFragments.keyValueStatements`), `@rapiq/adapter-typeorm`
 * runs it in `hydrate()`.
 *
 * @experimental
 */
export type KeyValueLoader<T extends KeyValueTableBase = KeyValueTableBase> = {
    selection: KeyValueSelection<T>,
    /**
     * The distinct parent ids of `records` (null and undefined
     * skipped), read under the table's `parentKey` (default `id`),
     * also after an earlier merge removed an appended parent key.
     */
    parentIds(records: ObjectLiteral[]): unknown[],
    /**
     * Render which rows of the table to read into `scope`, whose fields
     * are columns of the table: the table's `condition`
     * (case-sensitively, by the plan rules of a filter), then
     * `<keyColumn> in (<names>)`, or `<keyColumn> not in (<excluded>)`
     * for a whole-map read with exclusions. The backend adds the
     * parent restriction `<foreignKey> in (<parentIds>)` first, binding
     * the list its own way.
     */
    where(scope: IFiltersAdapter): void,
    /**
     * Gate, decode and mount the rows onto `records`, then drop the
     * appended parent keys once every loader of the set has merged
     * (see `KeyValueStatement.merge`).
     */
    merge(records: ObjectLiteral[], rows: ObjectLiteral[]): void | Promise<void>,
};

/**
 * The key-value loads one execute() picked from the requested fields.
 *
 * @experimental
 */
export type KeyValueSelectionPlan<T extends KeyValueTableBase = KeyValueTableBase> = {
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
