/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import { normalizeParentKey } from '../keys/parent';
import type { KeyValueMount } from './mount';
import type { KeyValueSelection } from './types';

/**
 * How the rows of a load are matched with their records and read.
 */
type KeyValueRowReader = {
    /**
     * The parent id of a record of the scope.
     */
    parentOf(record: ObjectLiteral): unknown,
    /**
     * The parent id a row hangs off.
     */
    parentOfRow(row: ObjectLiteral): unknown,
    /**
     * The stored name of a row.
     */
    nameOfRow(row: ObjectLiteral): unknown,
    /**
     * The value a row mounts.
     */
    decode(row: ObjectLiteral): unknown,
};

/**
 * Mount the rows of one load onto `records`, the records of the
 * selection's scope: each record gets the decoded values of the rows
 * hanging off its parent id (compared by `normalizeParentKey()`),
 * restricted to the selected names and without the excluded ones. A
 * null or undefined parent id, of a row or of a record, matches nothing.
 * A flat mount mounts a requested name without a row as `null`; a prefix
 * mount leaves it absent and mounts `{}` for a record without rows.
 * `round` is the hydration round of the load (`KeyLoaded.round`).
 *
 * @internal
 */
export function mountKeyValueRows(
    records: ObjectLiteral[],
    selection: KeyValueSelection,
    rows: ObjectLiteral[],
    mount: KeyValueMount,
    reader: KeyValueRowReader,
    round?: WeakSet<ObjectLiteral>,
) : void {
    const byParent = new Map<unknown, ObjectLiteral[]>();

    for (const row of rows) {
        const parent = reader.parentOfRow(row);

        if (parent === null || typeof parent === 'undefined') {
            continue;
        }

        const key = normalizeParentKey(parent);
        const list = byParent.get(key);

        if (list) {
            list.push(row);
        } else {
            byParent.set(key, [row]);
        }
    }

    const names = selection.names ? new Set(selection.names) : undefined;
    const excluded = selection.excluded ? new Set(selection.excluded) : undefined;

    for (const record of records) {
        // no prototype: a stored name such as `__proto__` stays an own
        // property instead of reaching the prototype setter.
        const values : Record<string, unknown> = Object.create(null);

        if (typeof mount.prefix === 'undefined') {
            for (const name of selection.names || []) {
                values[name] = null;
            }
        }

        const parent = reader.parentOf(record);
        const matched = parent === null || typeof parent === 'undefined' ?
            [] :
            byParent.get(normalizeParentKey(parent)) || [];

        for (const row of matched) {
            const name = reader.nameOfRow(row);

            if (typeof name !== 'string') {
                continue;
            }

            if (names && !names.has(name)) {
                continue;
            }

            if (excluded && excluded.has(name)) {
                continue;
            }

            values[name] = reader.decode(row);
        }

        mount.apply(record, values, round);
    }
}
