/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FieldOperator, ICondition, ObjectLiteral } from '@rapiq/core';

export type KeyValueOperand = {
    value: string,
    /**
     * A further condition on the key-value row for this operand (e.g.
     * `eq('value_type', 'boolean')`), its fields columns of the
     * key-value table.
     */
    condition?: ICondition,
};

export type KeyValueMount = {
    /**
     * Maps a requested name to the stored key, or undefined when the
     * mount does not serve it.
     */
    resolve: (key: string) => string | undefined,
    /**
     * Writes the decoded values (name -> value) onto the entity.
     */
    apply: (entity: ObjectLiteral, values: Record<string, unknown>) => void,
    /**
     * The names the mount serves, when it is a closed set.
     */
    names?: string[],
};

export type KeyValueTableBase<ROW extends ObjectLiteral = ObjectLiteral> = {
    /**
     * The condition every row of the table satisfies (e.g.
     * `eq('kind', 'internal')`), its fields columns of the key-value
     * table, rendered by the same rules as a filter. Rows outside it
     * are invisible.
     */
    condition?: ICondition,
    mount: KeyValueMount,
    decode: (row: ROW) => unknown,
    encode: (operand: unknown, name: string) => KeyValueOperand | undefined,
    foreignKey: string,
    parentKey?: string,
    keyColumn?: string,
    valueColumn?: string,
};

export type KeyValueTable<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueTableBase<ROW> & {
    table: string,
};

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueResolved<T extends KeyValueTableBase = KeyValueTableBase> = {
    table: T,
    key: string,
    name: string,
};

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueSelection<T extends KeyValueTableBase = KeyValueTableBase> = {
    table: T,
    /**
     * undefined = all rows under `condition`
     */
    names: string[] | undefined,
    /**
     * Stored names excluded by the request, set only when `names` is
     * undefined: the load reads every row, the mount skips these.
     */
    excluded?: string[],
};

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueRowReader = {
    parentOf(record: ObjectLiteral): unknown,
    parentOfRow(row: ObjectLiteral): unknown,
    nameOfRow(row: ObjectLiteral): string,
};

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueSelectField = {
    name: string,
    operator?: `${FieldOperator}`,
};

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
     * Mount the decoded rows onto `records` (a requested name without a
     * row mounts `null`). The last merge of an execute()'s loads, in
     * whatever order they run, drops the parent keys the adapter
     * appended to the selection only for the loads; until then the
     * records keep them for the next `build`.
     */
    merge(records: ObjectLiteral[], rows: ObjectLiteral[]): void,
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
     * A served name was explicitly included. Without one, the loads
     * read the declared names minus the excluded next to every column.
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

/**
 * The key-value tables of one adapter: name resolution, load
 * selection and mounting. Sub-adapters and loads depend on this
 * contract; `KeyValueTableRegistry` is the built-in implementation.
 *
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export interface IKeyValueTableRegistry<T extends KeyValueTableBase = KeyValueTableBase> {
    /**
     * The number of tables.
     */
    readonly size: number;

    /**
     * Resolve an undotted key to the table serving it.
     */
    resolve(key: string): KeyValueResolved<T> | undefined;

    /**
     * Refuse keys (root columns and relations) a table also serves.
     */
    assertNoOverlap(keys: string[]): void;

    /**
     * Which stored names each table loads for a fieldset.
     */
    select(fields: KeyValueSelectField[]): KeyValueSelection<T>[];

    /**
     * Mount loaded rows onto their parent records.
     */
    mount(
        records: ObjectLiteral[],
        selection: KeyValueSelection<T>,
        rows: ObjectLiteral[],
        read: KeyValueRowReader,
    ): void;
}
