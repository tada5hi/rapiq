/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver, ObjectLiteral } from '@rapiq/core';

/**
 * One batched load of a record read: it mounts onto the records of
 * `scope` (`''` for the root), correlated on their `parentKey`. A backend
 * extends it with what it needs to run the load (a statement, a fetch).
 */
export type KeyLoad = {
    /**
     * The relation path whose records the load mounts onto.
     */
    scope: string,
    /**
     * The property of those records holding the parent id the load
     * correlates on.
     */
    parentKey: string,
};

/**
 * What a load set hands to `IKeyResolver.mount` for one load: the load,
 * the rows it read, how a record of its scope names its parent id
 * (also after the parent key was stripped) and the hydration round it
 * belongs to.
 */
export type KeyLoaded<LOAD extends KeyLoad = KeyLoad> = {
    load: LOAD,
    rows: ObjectLiteral[],
    parentOf: (record: ObjectLiteral) => unknown,
    /**
     * The objects the mounts of this hydration round created (a map
     * under a prefix, say). A mount extends one it meets again, since
     * another load of the round reached the same record, and replaces
     * anything else, so a repeated load drops what its rows no longer
     * hold. Without it, every mount replaces.
     */
    round?: WeakSet<ObjectLiteral>,
};

/**
 * A key resolver mounting the loads of a load set.
 */
export type KeyLoadMounter<LOAD extends KeyLoad = KeyLoad> = Pick<IKeyResolver<any, any, any, KeyLoaded<LOAD>>, 'mount'>;

/**
 * A parent key the adapter added to the selection of a scope only for
 * the loads.
 */
export type KeyLoadAppendedKey = {
    scope: string,
    key: string,
};

/**
 * A key the selection of a scope reads on its own, not appended for a
 * load.
 */
export type KeyLoadSelectedKey = {
    scope: string,
    key: string,
};

/**
 * A load of a record read with the resolver it came from.
 */
export type KeyLoadPlanItem<
    LOAD extends KeyLoad = KeyLoad,
    RESOLVER extends KeyLoadMounter<LOAD> = KeyLoadMounter<LOAD>,
> = {
    resolver: RESOLVER,
    load: LOAD,
};

/**
 * One hydration round of a load set: a merge belongs to the round that
 * was current when it started, also when its mount finishes later.
 */
export type KeyLoadRound<
    LOAD extends KeyLoad = KeyLoad,
    RESOLVER extends KeyLoadMounter<LOAD> = KeyLoadMounter<LOAD>,
> = {
    /**
     * The items of the round not merged yet or whose mount has not
     * finished.
     */
    pending: Set<KeyLoadPlanItem<LOAD, RESOLVER>>,
    /**
     * The items merged in the round; merging one again starts the next.
     */
    merged: Set<KeyLoadPlanItem<LOAD, RESOLVER>>,
    /**
     * The objects the mounts of the round created (`KeyLoaded.round`).
     */
    objects: WeakSet<ObjectLiteral>,
    /**
     * The records of superseded rounds that finished while this one
     * still mounted: stripped with its own after its last merge.
     */
    carried: ObjectLiteral[][],
};

/**
 * The loads one record read needs, the parent keys appended to the
 * selection only for them and the scopes selecting an appended key on
 * their own.
 */
export type KeyLoadPlan<
    LOAD extends KeyLoad = KeyLoad,
    RESOLVER extends KeyLoadMounter<LOAD> = KeyLoadMounter<LOAD>,
> = {
    items: KeyLoadPlanItem<LOAD, RESOLVER>[],
    appended: KeyLoadAppendedKey[],
    /**
     * For each appended key, every scope (the root, a load's or any
     * other read one) whose selection reads it on its own: a record one
     * of them reaches keeps the key, though another scope appended it.
     * Without it, the root and the scope of each load or append that
     * did not append a key count as selecting it, and no other scope
     * does.
     */
    selected?: KeyLoadSelectedKey[],
};

export type KeyResolverSetOptions<CONTEXT> = {
    /**
     * The context `IKeyResolver.has` is asked in outside a filter.
     */
    context: () => CONTEXT,
    /**
     * Whether a dotted head of a key is a relation path of the root.
     */
    isRelationPath: (path: string) => boolean,
};
