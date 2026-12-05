/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { KeyResolverRegistry } from '@rapiq/adapter-kit';
import type { FiltersAdapter, SqlKeyResolver } from '../../../src';

/**
 * Hand `resolvers` to a standalone filters adapter, as the root
 * `Adapter` shares its own.
 */
export function withKeyResolvers<T extends FiltersAdapter>(filters: T, resolvers: SqlKeyResolver[]) : T {
    filters.setKeyResolverRegistry(new KeyResolverRegistry(resolvers, {
        context: () => filters.keyContext(),
        isRelationPath: () => true,
    }));

    return filters;
}
