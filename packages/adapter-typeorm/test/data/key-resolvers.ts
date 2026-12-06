/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyResolverMap, SchemaRegistry } from '@rapiq/core';
import type { EntityMetadata, EntityTarget, SelectQueryBuilder } from 'typeorm';
import type { TypeormAdapterOptions, TypeormKeyResolver } from '../../src';
import { buildEntitySchemaName, defineSchemaRegistryWithDataSource } from '../../src';

/**
 * The schemas a data source derives, once per metadata collection
 * (`initialize()` builds a new one).
 */
const registries = new WeakMap<readonly EntityMetadata[], SchemaRegistry>();

function registryOf(queryBuilder: SelectQueryBuilder<any>) : SchemaRegistry {
    const { connection } = queryBuilder;
    let registry = registries.get(connection.entityMetadatas);

    if (!registry) {
        registry = defineSchemaRegistryWithDataSource(connection);
        registries.set(connection.entityMetadatas, registry);
    }

    return registry;
}

/**
 * The adapter options serving the key resolvers of each entry on the
 * entities of its target wherever the query of `queryBuilder` reaches
 * them: each list is registered under the schema the data source
 * derives for its entity (`defineSchemaRegistryWithDataSource()`), and
 * the builder's root names the schema of the query.
 */
export function serveKeysOf(
    queryBuilder: SelectQueryBuilder<any>,
    ...entries: [EntityTarget<any>, TypeormKeyResolver[]][]
) : Required<Pick<TypeormAdapterOptions, 'keyResolvers' | 'schema' | 'registry'>> {
    const { connection } = queryBuilder;
    const keyResolvers : Record<string, TypeormKeyResolver[]> = {};

    for (const [target, resolvers] of entries) {
        const name = buildEntitySchemaName(connection.getMetadata(target));

        keyResolvers[name] = [...(keyResolvers[name] ?? []), ...resolvers];
    }

    return {
        keyResolvers: keyResolvers as KeyResolverMap<TypeormKeyResolver>,
        schema: buildEntitySchemaName(queryBuilder.expressionMap.mainAlias!.metadata),
        registry: registryOf(queryBuilder),
    };
}

/**
 * The adapter options serving `resolvers` on the entities of the
 * builder's root wherever its query reaches them (see
 * {@link serveKeysOf}).
 */
export function serveKeys(
    queryBuilder: SelectQueryBuilder<any>,
    resolvers: TypeormKeyResolver[],
) : Required<Pick<TypeormAdapterOptions, 'keyResolvers' | 'schema' | 'registry'>> {
    return serveKeysOf(queryBuilder, [queryBuilder.expressionMap.mainAlias!.target, resolvers]);
}
