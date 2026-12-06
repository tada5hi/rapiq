/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, isPropertySet, toIssuePath } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { KeyLoad } from './types';

/**
 * The own value of `key` on `record`: an inherited member (`toString`,
 * `constructor`) is no value of the record.
 */
function readOwnValue(record: ObjectLiteral, key: string) : unknown {
    return isPropertySet(record, key) ? record[key] : undefined;
}

/**
 * The parent id of `record` under `key`: the own value, or the one an
 * earlier strip moved into `dropped`. A key holding `undefined` counts
 * as absent, since an entity class declares every property as a field
 * and a property the read omits stays an own property holding
 * `undefined`.
 */
export function readParentKey(
    record: ObjectLiteral,
    key: string | undefined,
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
) : unknown {
    if (typeof key === 'undefined') {
        return undefined;
    }

    const value = readOwnValue(record, key);

    if (typeof value !== 'undefined') {
        return value;
    }

    const values = dropped.get(record);

    return values ? readOwnValue(values, key) : undefined;
}

/**
 * Remove a key the adapter selected only for a load (a parent key, a
 * required column, a relation of rows) from `record`, keeping its value
 * in `dropped` for a later load of the same record.
 */
export function stripKey(
    record: ObjectLiteral,
    key: string,
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
) : void {
    if (typeof readOwnValue(record, key) === 'undefined') {
        return;
    }

    let values = dropped.get(record);

    if (!values) {
        values = {};
        dropped.set(record, values);
    }

    values[key] = record[key];
    delete record[key];
}

/**
 * Put a key an earlier strip removed back onto `record`, so a later
 * load reads it off the record again (a column its mount requires).
 */
export function restoreKey(
    record: ObjectLiteral,
    key: string,
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
) : void {
    const values = dropped.get(record);

    if (!values || !isPropertySet(values, key) || typeof readOwnValue(record, key) !== 'undefined') {
        return;
    }

    record[key] = values[key];
}

/**
 * Refuse a load an adapter cannot run, when it is planned: one reading
 * rows (`reads`: it has a fetch, a statement or a relation) without a
 * parent key to read them for (`featureUnsupported('key-load:parent-key')`:
 * it would never read), and one requiring a column that is no property
 * of the records of its scope, a dotted path say
 * (`featureUnsupported('key-load:requires')`: a backend selects and
 * strips a property of the records only).
 */
export function assertKeyLoad(load: KeyLoad, reads: boolean) : void {
    if (reads && typeof load.parentKey === 'undefined') {
        throw AdapterError.featureUnsupported(
            'key-load:parent-key',
            `A load of the scope "${load.scope}" reads rows but names no parentKey to read them for.`,
        );
    }

    for (const key of load.requires || []) {
        if (toIssuePath(key).length !== 1) {
            throw AdapterError.featureUnsupported(
                'key-load:requires',
                `A load of the scope "${load.scope}" requires "${key}", which is no property of its records.`,
            );
        }
    }
}

/**
 * A driver may hand the same id back as a number on one side and a
 * string on the other (a pg int4 primary key next to an int8
 * reference), so numeric keys are compared in their string form. A
 * binary key (a `binary(16)` uuid read as a Buffer) is a fresh object
 * per row and is compared by its hex form. Rows are grouped by, and
 * records matched on, this form of their parent id.
 */
export function normalizeParentKey(value: unknown) : unknown {
    if (typeof value === 'number' || typeof value === 'bigint') {
        return String(value);
    }

    if (value instanceof Uint8Array) {
        let output = '';

        for (const byte of value) {
            output += byte.toString(16).padStart(2, '0');
        }

        return output;
    }

    return value;
}
