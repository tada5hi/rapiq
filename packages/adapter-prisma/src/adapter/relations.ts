/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IRelations } from '@rapiq/core';
import { AdapterError } from '@rapiq/core';
import type { PrismaKeyValueRegistry } from '../key-value';

/**
 * Canonical relation paths a query hydrates, parents included and
 * deduplicated, e.g. `['items', 'items.realm']`. A key-value relation
 * a source of `keyValues` serves (`nestedKeyValueMount`) is read from
 * the source relation instead and left out; a relation below it is
 * refused with `featureUnsupported('relations:key-value-child')`. A
 * relation carrying a key gate (`keyValueGate`) no source serves is
 * refused with `featureUnsupported('relations:key-value-gate')`.
 *
 * Unlike the SQL backends there are no join aliases to derive:
 * prisma addresses relations positionally through nested
 * `include`/`select`, so paths are all the selection needs.
 */
export function collectRelationPaths(
    relations: IRelations,
    keyValues?: PrismaKeyValueRegistry,
) : string[] {
    const output : string[] = [];

    for (const relation of relations.value) {
        if (keyValues) {
            if (keyValues.isRelation(relation.name)) {
                continue;
            }

            if (keyValues.isRelationKey(relation.name)) {
                throw AdapterError.featureUnsupported('relations:key-value-child');
            }
        }

        // a key gate decides per request which keys of a key-value relation
        // a whole-map read keeps; without a source serving the relation
        // there is no load to apply it to, and dropping it would expose
        // every key.
        if (relation.keyValueGate) {
            throw AdapterError.featureUnsupported('relations:key-value-gate');
        }

        const segments = relation.name.split('.');

        for (let i = 0; i < segments.length; i++) {
            const current = segments.slice(0, i + 1).join('.');

            if (!output.includes(current)) {
                output.push(current);
            }
        }
    }

    return output;
}
