/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject, toIssuePath } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { PathKey } from './types';

/**
 * Collect the records a relation path reaches, walking `path` from the
 * root `records`: a to-one relation contributes its object, a to-many
 * relation every object element, a missing or null relation nothing.
 * The root path (`''`) answers the root records. A record reached twice
 * is collected once.
 */
export function collectPathRecords(records: ObjectLiteral[], path: string) : ObjectLiteral[] {
    let current = records.filter((record) => isObject(record));

    if (path.length === 0) {
        return current;
    }

    for (const segment of toIssuePath(path)) {
        const next = new Set<ObjectLiteral>();

        for (const record of current) {
            if (!Object.prototype.hasOwnProperty.call(record, segment)) {
                continue;
            }

            const value = record[segment];

            if (Array.isArray(value)) {
                for (const element of value) {
                    if (isObject(element)) {
                        next.add(element);
                    }
                }
            } else if (isObject(value)) {
                next.add(value);
            }
        }

        current = [...next];
    }

    return current;
}

/**
 * Remove each key from the records of its relation path, in place: the
 * keys an adapter selected only for its own use (a field condition
 * operand, say) once that use is over.
 */
export function removePathKeys(records: ObjectLiteral[], keys: PathKey[]) : void {
    for (const { path, name } of keys) {
        for (const record of collectPathRecords(records, path)) {
            delete record[name];
        }
    }
}
