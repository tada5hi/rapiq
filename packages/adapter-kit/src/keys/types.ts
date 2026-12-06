/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver, ObjectLiteral, ScopedKey } from '@rapiq/core';

/**
 * One batched load of a record read: it mounts onto the records of
 * `scope` (`''` for the root), correlated on their `reference`. A
 * backend extends it with what it needs to run the load (a statement, a
 * fetch); a load without one reads no rows and mounts with none (a key
 * computed from the record, say).
 */
export type KeyLoad = {
    /**
     * The relation path whose records the load mounts onto.
     */
    scope: string,
    /**
     * The property of those records the rows it reads point at (`id`),
     * or several (`['lat', 'lon']`): the load reads for the distinct
     * values of one, or for one object per distinct combination of
     * several (`{ lat, lon }`, compared by value, a combination holding
     * null or undefined skipped). A load reading rows names it (else it
     * is refused with `featureUnsupported('key-load:reference')`); one
     * reading none leaves it out. A read whose fieldset narrows the scope
     * selects its columns and drops them from the records again after
     * the loads, unless the fieldset picked them itself.
     */
    reference?: string | string[],
    /**
     * Columns of the records of `scope` the resolver's mount reads
     * without reading rows (`first_name`, `last_name` for a computed
     * `fullName`), each a property of them (a dotted path is refused
     * with `featureUnsupported('key-load:requires')`): a read whose
     * fieldset narrows the scope selects them too and drops them from
     * the records again after the loads, unless the fieldset picked them
     * itself.
     */
    requires?: string[],
};

/**
 * What a load set hands to `IKeyResolver.mount` for one load: the load,
 * the rows it read, the reference of a record of its scope (also after
 * its columns were stripped; undefined without one) and the hydration
 * round it belongs to. For a reference of several columns,
 * `referenceOf(record)` answers the very object the read received for
 * the record's combination, so a `Map` keyed by those objects finds a
 * record's value by identity.
 */
export type KeyLoaded<LOAD extends KeyLoad = KeyLoad> = {
    load: LOAD,
    rows: ObjectLiteral[],
    referenceOf: (record: ObjectLiteral) => unknown,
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
 * A reference, or a column a load requires, the adapter added to the
 * selection of a scope only for the loads.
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
 * The loads one record read needs, the keys appended to the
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

export type KeyResolverRegistryOptions<CONTEXT> = {
    /**
     * The context `IKeyResolver.has` is asked in outside a filter.
     */
    context: () => CONTEXT,
    /**
     * Whether a dotted head of a key is a relation path of the root.
     */
    isRelationPath: (path: string) => boolean,
    /**
     * Whether the records of `key.scope` store `key.name` themselves (a
     * column, a relation), from the adapter's metadata: `resolve()`
     * refuses a resolver without its own `validate` hook claiming such a
     * key (`featureUnsupported('key-resolver:overlap')`). Without it, a
     * resolver claiming a column serves it in its place.
     */
    isStored?: (key: ScopedKey) => boolean,
};
