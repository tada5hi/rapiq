/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { pathToArray } from 'pathtrace';
import type { ObjectLiteral } from '../types';
import { hasOwnProperty, isObject } from '../utils';

/**
 * Collect the entities a scope addresses, walking the relation path
 * `scope` from the root `records`: a to-one relation contributes its
 * object, a to-many relation every object element, a missing or null
 * relation nothing. The root scope (`''`) answers the root records.
 * An entity reached twice is collected once.
 *
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export function collectScopeRecords(records: ObjectLiteral[], scope: string): ObjectLiteral[] {
    let current = records.filter((record) => isObject(record));

    if (scope.length === 0) {
        return current;
    }

    for (const segment of pathToArray(scope)) {
        const key = String(segment);
        const next = new Set<ObjectLiteral>();

        for (const record of current) {
            if (!hasOwnProperty(record, key)) {
                continue;
            }

            const value = record[key];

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
