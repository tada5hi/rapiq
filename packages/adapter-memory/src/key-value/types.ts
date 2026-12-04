/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, KeyValueSource, ObjectLiteral } from '@rapiq/core';

/**
 * A key-value side table held in memory: `(name, value)` rows hanging
 * off a parent entity, served as ordinary keys of that entity. The
 * counterpart of the SQL adapters' `SqlKeyValueSource`, with the rows in
 * place of a table name.
 */
export type MemoryKeyValueSource<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueSource<ROW> & {
    /**
     * The side table. It is read when the query compiles.
     */
    rows: ROW[],
    /**
     * The row property holding the parent's `parentKey` value.
     */
    foreignKey: string,
    /**
     * The parent property the rows reference. Default: `id`.
     */
    parentKey?: string,
    /**
     * The row property holding the stored name. Default: `name`.
     */
    keyColumn?: string,
    /**
     * The row property holding the stored value. Default: `value`.
     */
    valueColumn?: string,
    /**
     * A condition every row of this source satisfies (a partition or a
     * type tag), its fields named as row properties. Server-authored,
     * so it compares case-sensitively.
     */
    condition?: ICondition,
    /**
     * The relation paths whose records own the rows (`user`,
     * `session.user`; `''` for the root). Default: `['']`, the root
     * only.
     */
    paths?: string[],
};

/**
 * Mounts the served names and key-value relations a query loads onto
 * a page of records.
 */
export type KeyValueMounter<T = ObjectLiteral> = {
    /**
     * Copies of `records` (along every path a value mounts on) with the
     * values mounted. A key gate must answer synchronously; a Promise is
     * refused with `featureUnsupported('relations:key-value-async-gate')`.
     */
    mount(records: T[]): T[],
    /**
     * `mount`, awaiting an asynchronous key gate.
     */
    mountAsync(records: T[]): Promise<T[]>,
};
