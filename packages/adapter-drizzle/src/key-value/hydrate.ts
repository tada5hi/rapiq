/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueSelection, ObjectLiteral } from '@rapiq/core';
import { hydrateKeyValueSelections, isObject, isPropertySet } from '@rapiq/core';
import type {
    DrizzleKeyValueHydrate,
    DrizzleKeyValueLoad,
    DrizzleKeyValueRegistry,
    DrizzleKeyValueSource,
} from './types';

/**
 * The rows drizzle nests under an entity in the source relation.
 */
function rowsOf(source: DrizzleKeyValueSource, entity: ObjectLiteral) : ObjectLiteral[] {
    const value = isPropertySet(entity, source.relation) ? entity[source.relation] : undefined;

    return Array.isArray(value) ? value.filter((row) => isObject(row)) : [];
}

/**
 * Compile the loads of a query into the hydrate step of its execute
 * result (see {@link DrizzleKeyValueHydrate}).
 */
export function createKeyValueHydrate(
    registry: DrizzleKeyValueRegistry | undefined,
    loads: DrizzleKeyValueLoad[],
) : DrizzleKeyValueHydrate {
    if (!registry || loads.length === 0) {
        return () => undefined;
    }

    // kept source relation -> the forced fields to strip from its rows.
    const kept = new Map<KeyValueSelection<DrizzleKeyValueSource>, string[]>();

    for (const load of loads) {
        if (load.keep) {
            kept.set(load.selection, load.strip || []);
        }
    }

    return (records) => hydrateKeyValueSelections(
        registry,
        records,
        loads.map((load) => load.selection),
        {
            rowsOf,
            nameOf: (source, row) => String(row[source.keyField || 'name']),
            mounted: (selection, entities) => {
                // the raw relation stays only when the query requests
                // it, without the fields only the mount needed.
                const strip = kept.get(selection);

                if (strip) {
                    for (const entity of entities) {
                        for (const row of rowsOf(selection.source, entity)) {
                            for (const name of strip) {
                                delete row[name];
                            }
                        }
                    }

                    return;
                }

                for (const entity of entities) {
                    delete entity[selection.source.relation];
                }
            },
        },
    );
}
