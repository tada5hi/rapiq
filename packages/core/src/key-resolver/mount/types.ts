/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '../../types';

type KeyMountBase = {
    /**
     * The stored name a requested name (relative to its records) reads,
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
 * How the names a resolver serves mount onto an entity they are read
 * for: a closed set of flat `names`
 * (`flatKeyMount()`), or every key below a wildcard `prefix`
 * (`prefixKeyMount()`): its keys resolve as `<prefix>.<key>`, they
 * mount as a map under `<prefix>`, and a read of `<prefix>` loads every
 * key.
 */
export type KeyMount = KeyMountBase & (
    { names: string[], prefix?: undefined } |
    { prefix: string, names?: undefined }
);

/**
 * Which stored names a source loads for the records at one relation
 * path.
 */
export type KeyProjection = {
    /**
     * The stored names to load, the only names a load may narrow by
     * (`in (<names>)`, a superset of the exact names under any
     * collation; the mount takes only the exact names); undefined loads
     * every row.
     */
    names: string[] | undefined,
    /**
     * Stored names the request excluded, set only when `names` is
     * undefined. The mount skips exactly these names; a load must not
     * narrow by them, since `not in` under a case-insensitive collation
     * would also drop a case variant (`SALARY` for `salary`) the mount
     * keeps.
     */
    excluded?: string[],
};
