/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FieldOperator, ObjectLiteral, RelationKeysValidator } from '@rapiq/core';
import type { KeyValueTableBase } from '../table';

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueResolved<T extends KeyValueTableBase = KeyValueTableBase> = {
    table: T,
    /**
     * The stored key.
     */
    key: string,
    /**
     * The requested name: the key as requested for a flat mount,
     * relative to the relation for a nested one (`attributes.app.theme`
     * -> `app.theme`).
     */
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
    /**
     * The deferred key gate of the relation a nested mount serves, set
     * only when `names` is undefined (a whole-map read): the loaded names
     * run through it as `<relation>.<name>` before mounting (see
     * `gateKeyValueSelection`). Named keys were gated at parse time.
     */
    validateKeys?: RelationKeysValidator,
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
     * Resolve a key to the table serving it: an undotted name of a flat
     * mount, or `<relation>.<key>` of a nested one.
     */
    resolve(key: string): KeyValueResolved<T> | undefined;

    /**
     * Refuse keys (root columns and relations) a table also serves.
     */
    assertNoOverlap(keys: string[]): void;

    /**
     * Which stored names each table loads for a fieldset and the
     * query's included relations (`relations`, default none): a nested
     * table loads only for an included relation or requested keys.
     */
    select(fields: KeyValueSelectField[], relations?: string[]): KeyValueSelection<T>[];

    /**
     * Whether a mount serves the root relation `name` as a whole, so
     * it must not be joined.
     */
    isRelation(name: string): boolean;

    /**
     * Whether a nested mount serves `key` as `<relation>.<key>`.
     */
    isRelationKey(key: string): boolean;

    /**
     * Mount loaded rows onto their parent records. A nested table
     * mounts a map per record, empty for a parent without rows.
     */
    mount(
        records: ObjectLiteral[],
        selection: KeyValueSelection<T>,
        rows: ObjectLiteral[],
        read: KeyValueRowReader,
    ): void;
}
