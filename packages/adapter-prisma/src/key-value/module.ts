/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, KeyValueSourceRegistry } from '@rapiq/core';
import type { IMetadata } from '../metadata';
import type { PrismaKeyValueRegistry, PrismaKeyValueSource } from './types';

/**
 * The owner of every source when the root model is unknown: the
 * sources then serve the root only.
 */
const ROOT = Symbol('root');

/**
 * The registry of `sources`: a source serves the root and every
 * relation path of a query whose model (`metadata.getModel`) is the
 * source's `model`. Without `getModel` the sources serve the root
 * only: matched against `model` (the bound model name) when known,
 * otherwise all of them, provided they share one model; sources of
 * several models are then refused with
 * `featureUnsupported('key-value:owner-unresolved')`. A served name the owner model stores itself
 * (`metadata.hasField`), and two sources of one model serving one
 * name, are refused with `featureUnsupported('key-value:overlap')`;
 * two sources of one model reading one relation field with
 * `featureUnsupported('key-value:relation-shared')`, since prisma
 * selects a relation field once per level. Undefined without sources.
 */
export function createKeyValueRegistry(
    sources: PrismaKeyValueSource[] | undefined,
    metadata: IMetadata,
    model?: string,
) : PrismaKeyValueRegistry | undefined {
    if (!sources || sources.length === 0) {
        return undefined;
    }

    for (let i = 0; i < sources.length; i++) {
        const source = sources[i] as PrismaKeyValueSource;

        for (let j = i + 1; j < sources.length; j++) {
            const other = sources[j] as PrismaKeyValueSource;

            if (other.model === source.model && other.relation === source.relation) {
                throw AdapterError.featureUnsupported('key-value:relation-shared');
            }
        }

        if (metadata.hasField) {
            const names = [...(source.mount.names || [])];

            if (typeof source.mount.relation !== 'undefined') {
                names.push(source.mount.relation);
            }

            for (const name of names) {
                if (metadata.hasField(source.model, name)) {
                    throw AdapterError.featureUnsupported('key-value:overlap');
                }
            }
        }
    }

    if (metadata.getModel) {
        const getModel = metadata.getModel.bind(metadata);

        return new KeyValueSourceRegistry(sources, {
            ownersOf: (item) => [item.model],
            ownerAt: (scope) => getModel(scope),
        });
    }

    if (typeof model !== 'undefined') {
        return new KeyValueSourceRegistry(sources, {
            ownersOf: (item) => [item.model],
            ownerAt: (scope) => (scope.length === 0 ? model : undefined),
        });
    }

    // the root is unknown: only sources of a single model can be
    // taken to be its own; sources of several would render a relation
    // of one model on the root of another.
    const owners = new Set(sources.map((source) => source.model));

    if (owners.size > 1) {
        throw AdapterError.featureUnsupported('key-value:owner-unresolved');
    }

    return new KeyValueSourceRegistry(sources, {
        ownersOf: () => [ROOT],
        ownerAt: (scope) => (scope.length === 0 ? ROOT : undefined),
    });
}
