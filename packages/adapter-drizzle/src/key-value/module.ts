/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, KeyValueSourceRegistry } from '@rapiq/core';
import type { IMetadata } from '../metadata';
import type { DrizzleKeyValueRegistry, DrizzleKeyValueSource } from './types';

/**
 * The owner of every source when the root table is unknown: the
 * sources then serve the root only.
 */
const ROOT = Symbol('root');

/**
 * The registry of `sources`: a source serves the root and every
 * relation path of a query whose table (`metadata.getTable`) is the
 * source's `table`. Without `getTable` every source serves the root
 * only, provided they share one table; sources of several tables are
 * then refused with `featureUnsupported('key-value:owner-unresolved')`.
 * A served name the owner table stores itself
 * (`metadata.hasField`), and two sources of one table serving one
 * name, are refused with `featureUnsupported('key-value:overlap')`;
 * two sources of one table reading one relation with
 * `featureUnsupported('key-value:relation-shared')`, since a `with`
 * entry names a relation once per level. Undefined without sources.
 */
export function createKeyValueRegistry(
    sources: DrizzleKeyValueSource[] | undefined,
    metadata: IMetadata,
) : DrizzleKeyValueRegistry | undefined {
    if (!sources || sources.length === 0) {
        return undefined;
    }

    for (let i = 0; i < sources.length; i++) {
        const source = sources[i] as DrizzleKeyValueSource;

        for (let j = i + 1; j < sources.length; j++) {
            const other = sources[j] as DrizzleKeyValueSource;

            if (other.table === source.table && other.relation === source.relation) {
                throw AdapterError.featureUnsupported('key-value:relation-shared');
            }
        }

        if (metadata.hasField) {
            const names = [...(source.mount.names || [])];

            if (typeof source.mount.relation !== 'undefined') {
                names.push(source.mount.relation);
            }

            for (const name of names) {
                if (metadata.hasField(source.table, name)) {
                    throw AdapterError.featureUnsupported('key-value:overlap');
                }
            }
        }
    }

    if (metadata.getTable) {
        const getTable = metadata.getTable.bind(metadata);

        return new KeyValueSourceRegistry(sources, {
            ownersOf: (item) => [item.table],
            ownerAt: (scope) => getTable(scope),
        });
    }

    // the root is unknown: only sources of a single table can be taken
    // to be its own; sources of several would render a relation of one
    // table on the root of another.
    const owners = new Set(sources.map((source) => source.table));

    if (owners.size > 1) {
        throw AdapterError.featureUnsupported('key-value:owner-unresolved');
    }

    return new KeyValueSourceRegistry(sources, {
        ownersOf: () => [ROOT],
        ownerAt: (scope) => (scope.length === 0 ? ROOT : undefined),
    });
}
