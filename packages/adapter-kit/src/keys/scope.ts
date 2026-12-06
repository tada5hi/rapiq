/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject, toIssuePath } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { RecordKey } from './types';

/**
 * Collect the records a scope addresses, walking the relation path
 * `scope` from the root `records`: a to-one relation contributes its
 * object, a to-many relation every object element, a missing or null
 * relation nothing. The root scope (`''`) answers the root records. A
 * record reached twice is collected once.
 */
export function collectScopeRecords(records: ObjectLiteral[], scope: string) : ObjectLiteral[] {
    let current = records.filter((record) => isObject(record));

    if (scope.length === 0) {
        return current;
    }

    for (const segment of toIssuePath(scope)) {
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
 * Remove each key from the records of its scope, in place: the keys an
 * adapter selected only for its own use (a field condition operand,
 * say) once that use is over.
 */
export function removeRecordKeys(records: ObjectLiteral[], keys: RecordKey[]) : void {
    for (const { scope, key } of keys) {
        for (const record of collectScopeRecords(records, scope)) {
            delete record[key];
        }
    }
}
