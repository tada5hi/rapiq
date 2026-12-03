/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FieldOperator, ObjectLiteral } from '@rapiq/core';
import type { KeyValueTableBase } from '../table';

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
