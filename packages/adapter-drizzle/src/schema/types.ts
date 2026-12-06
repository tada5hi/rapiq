/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyResolverMap } from '@rapiq/core';
import type { DrizzleKeyResolver } from '../keys';

export type AssertSchemaMatchesTableOptions = {
    /**
     * The key resolvers of the adapter by schema name
     * (`defineKeyResolvers()`): the keys the key relation resolvers
     * registered under the schema's name serve are accepted.
     */
    keyResolvers?: KeyResolverMap<DrizzleKeyResolver>,
};
