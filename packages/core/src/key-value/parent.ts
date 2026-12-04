/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '../types';

/**
 * The parent id of `record` under `key`: the own value, or the one an
 * earlier strip moved into `dropped`. A key holding `undefined` counts
 * as absent, since an entity class declares every property as a field
 * and a property the read omits stays an own property holding
 * `undefined`.
 *
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export function readKeyValueParent(
    record: ObjectLiteral,
    key: string,
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
) : unknown {
    if (typeof record[key] !== 'undefined') {
        return record[key];
    }

    return dropped.get(record)?.[key];
}

/**
 * Remove a parent key the adapter selected only for a key-value load
 * from `record`, keeping its value in `dropped` for a later load of
 * the same record.
 *
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export function stripKeyValueParent(
    record: ObjectLiteral,
    key: string,
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
) : void {
    if (typeof record[key] === 'undefined') {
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
 * A driver may hand the same id back as a number on one side and a
 * string on the other (a pg int4 primary key next to an int8
 * reference), so numeric keys are compared in their string form. A binary
 * key (a `binary(16)` uuid read as a Buffer) is a fresh object per row
 * and is compared by its hex form. Rows are grouped by, and records
 * matched on, this form of their parent id.
 *
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export function normalizeKeyValueParent(value: unknown) : unknown {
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
