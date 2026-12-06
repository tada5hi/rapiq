/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyResolverMap } from './types';

/**
 * Register key resolvers by the name of the schema whose records they
 * serve: `defineKeyResolvers({ user: [...], realm: [...] })`. A resolver
 * of `user` serves the keys of every user record a query reaches: the
 * root of a users query, `user.<key>` of an items query, two relation
 * paths of one query alike. The map is frozen and holds no state, so
 * one module-level map serves every read of an adapter; an adapter
 * takes it as its `keyResolvers` option, and a read may add a map of its
 * own. The storage resolvers of the adapter and the generic resolvers
 * (`defineComputedKey()`, `defineRemoteKey()`) register side by side; a generic
 * resolver may also be declared on its schema (`defineSchema({
 * keyResolvers })`).
 */
export function defineKeyResolvers<RESOLVER>(
    input: Readonly<Record<string, readonly RESOLVER[]>>,
) : KeyResolverMap<RESOLVER> {
    return Object.freeze(Object.fromEntries(
        Object.entries(input).map(([schema, items]) => [schema, Object.freeze([...items])]),
    ));
}
