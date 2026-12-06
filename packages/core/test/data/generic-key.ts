/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    GenericKeyResolver,
    KeyLoad,
    KeyLoaded,
    ObjectLiteral,
    SchemaKey,
} from '../../src';

export const key = (name: string, excluded = false) : SchemaKey => ({
    schema: 'user',
    name,
    ...(excluded ? { excluded } : {}),
});

/**
 * Plan and mount one load of `resolver` for `records`, the way an
 * adapter does: the fetch with the distinct references, the mount with
 * the rows it answered.
 */
export async function hydrate(
    resolver: GenericKeyResolver,
    records: ObjectLiteral[],
    keys: SchemaKey[],
    whole = false,
) : Promise<KeyLoad[]> {
    const loads = resolver.planLoads({ keys, whole }, undefined);

    for (const load of loads) {
        const read = (record: ObjectLiteral) => {
            const columns = typeof load.reference === 'string' ? [load.reference] : load.reference || [];

            return columns.length === 1 ? record[columns[0]!] : Object.fromEntries(columns.map((column) => [column, record[column]]));
        };
        const references = records.map(read);
        const rows = load.fetch ? await load.fetch(references) : [];
        const loaded : KeyLoaded = {
            load,
            rows,
            referenceOf: (record) => references[records.indexOf(record)],
        };

        resolver.mount(records, loaded);
    }

    return loads;
}
