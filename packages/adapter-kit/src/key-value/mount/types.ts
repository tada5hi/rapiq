/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';

type KeyValueMountBase = {
    /**
     * The stored name a requested name (relative to its scope) reads,
     * undefined when the mount does not serve it. A prefix mount does not
     * resolve its prefix itself: that is a whole-prefix read.
     */
    resolve: (name: string) => string | undefined,
    /**
     * Write the values (stored name -> value) onto the entity. `round`
     * holds the objects the mounts of the current hydration round
     * created (`KeyLoaded.round`): one met again is extended, anything
     * else replaced; without it, every call replaces.
     */
    apply: (entity: ObjectLiteral, values: Record<string, unknown>, round?: WeakSet<ObjectLiteral>) => void,
};

/**
 * How the names a key-value source stores mount onto an entity of the
 * scope they are read in: a closed set of flat `names`
 * (`flatKeyValueMount()`), or every key below a wildcard `prefix`
 * (`prefixKeyValueMount()`): its keys resolve as `<prefix>.<key>`, they
 * mount as a map under `<prefix>`, and a read of `<prefix>` loads every
 * key.
 */
export type KeyValueMount = KeyValueMountBase & (
    { names: string[], prefix?: undefined } |
    { prefix: string, names?: undefined }
);
