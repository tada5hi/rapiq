/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { KeyResolverRegistry } from '@rapiq/adapter-kit';
import type { KeyResolverMap } from '@rapiq/core';
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import type { FiltersAdapter, SqlKeyResolver } from '../../../src';

/**
 * The schemas of the records the key-value specs reach: the root
 * `user_role`, whose `user`, `users` and `session.user` are users, and
 * a `session`; `role`, `actor` and `items` have none.
 */
export function createSchemaRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({ name: 'user_role', schemaMapping: { users: 'user' } }));
    registry.add(defineSchema({ name: 'user' }));
    registry.add(defineSchema({ name: 'session' }));

    return registry;
}

/**
 * Hand `resolvers` to a standalone filters adapter, as the root
 * `Adapter` shares its own, its root records of the schema `schema`: a
 * list serves the root records.
 */
export function withKeyResolvers<T extends FiltersAdapter>(
    filters: T,
    resolvers: KeyResolverMap<SqlKeyResolver> | SqlKeyResolver[],
    schema = 'user_role',
) : T {
    filters.setKeyResolverRegistry(new KeyResolverRegistry<any, SqlKeyResolver>({}, {
        context: (path) => filters.keyContext(path),
        isRelationPath: () => true,
    }).forRead({
        resolvers: Array.isArray(resolvers) ? { [schema]: resolvers } : resolvers,
        schema,
        registry: createSchemaRegistry(),
    }));

    return filters;
}
