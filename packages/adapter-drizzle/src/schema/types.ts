/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DrizzleKeyResolver } from '../keys';

export type AssertSchemaMatchesTableOptions = {
    /**
     * The key resolvers of the adapter: the keys the key relation
     * resolvers of the table serve are accepted. One global list serves
     * every schema; resolvers of other tables are ignored.
     */
    keyResolvers?: DrizzleKeyResolver[],
};
