/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IKeyResolver,
    IQuery,
    KeyResolverMap,
    ObjectLiteral,
    PathKey,
    ResolvedKey,
    SchemaRegistry,
} from '@rapiq/core';

/**
 * One batched load of a record read: what a resolver reads for the
 * records at the relation path the adapter asked it for, correlated on
 * their `reference`; the adapter places the load there. A backend
 * extends it with what it needs to run the load (a statement, a fetch);
 * a load without one reads no rows and mounts with none (a key computed
 * from the record, say).
 */
export type KeyLoad = {
    /**
     * The property of those records the rows it reads point at (`id`),
     * or several (`['lat', 'lon']`): the load reads for the distinct
     * values of one, or for one object per distinct combination of
     * several (`{ lat, lon }`, compared by value, a combination holding
     * null or undefined skipped). A load reading rows names it (else it
     * is refused with `featureUnsupported('key-load:reference')`); one
     * reading none leaves it out. A read whose fieldset narrows the
     * records selects its columns and drops them from the records again after
     * the loads, unless the fieldset picked them itself.
     */
    reference?: string | string[],
    /**
     * Columns of the records the resolver's mount reads
     * without reading rows (`first_name`, `last_name` for a computed
     * `fullName`), each a property of them (a dotted path is refused
     * with `featureUnsupported('key-load:requires')`): a read whose
     * fieldset narrows the records selects them too and drops them from
     * the records again after the loads, unless the fieldset picked them
     * itself.
     */
    requires?: string[],
};

/**
 * What a load set hands to `IKeyResolver.mount` for one load: the load,
 * the rows it read, the reference of a record it mounts onto (also after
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
 * selection of the records at a relation path only for the loads.
 */
export type KeyLoadAppendedKey = {
    path: string,
    key: string,
};

/**
 * A key the selection of the records at a relation path reads on its
 * own, not appended for a load.
 */
export type KeyLoadSelectedKey = {
    path: string,
    key: string,
};

/**
 * A load of a record read with the resolver it came from and the
 * relation path whose records it mounts onto (`''` for the root).
 */
export type KeyLoadPlanItem<
    LOAD extends KeyLoad = KeyLoad,
    RESOLVER extends KeyLoadMounter<LOAD> = KeyLoadMounter<LOAD>,
> = {
    resolver: RESOLVER,
    load: LOAD,
    path: string,
};

/**
 * The loads one record read needs, the keys appended to the
 * selection only for them and the paths selecting an appended key on
 * their own.
 */
export type KeyLoadPlan<
    LOAD extends KeyLoad = KeyLoad,
    RESOLVER extends KeyLoadMounter<LOAD> = KeyLoadMounter<LOAD>,
> = {
    items: KeyLoadPlanItem<LOAD, RESOLVER>[],
    appended: KeyLoadAppendedKey[],
    /**
     * For each appended key, every path (the root, a load's or any
     * other read one) whose selection reads it on its own: a record one
     * of them reaches keeps the key, though another path appended it.
     * Without it, the root and the path of each load or append that
     * did not append a key count as selecting it, and no other path
     * does.
     */
    selected?: KeyLoadSelectedKey[],
};

/**
 * What an adapter binds its key resolvers to for a read
 * (`KeyResolverRegistry.bindRead`).
 */
export type KeyResolverReadInput<RESOLVER = unknown> = {
    /**
     * The query read: the schema it was parsed against names the schema
     * of its records.
     */
    query?: IQuery,
    /**
     * The read's own resolvers, by the name of the schema whose records
     * they serve.
     */
    resolvers?: KeyResolverMap<RESOLVER>,
    /**
     * The adapter's `schema` option, for a query built by hand.
     */
    schema?: string,
    /**
     * The adapter's `registry` option, for a query built by hand.
     */
    registry?: SchemaRegistry,
};

export type KeyResolverRegistryOptions<CONTEXT, RESOLVER = unknown> = {
    /**
     * The context a resolver is asked in for the records at a relation
     * path (`''` for the root).
     */
    context: (path: string) => CONTEXT,
    /**
     * Whether a dotted head of a key is a relation path of the root.
     */
    isRelationPath: (path: string) => boolean,
    /**
     * The name of the schema of the records at a relation path, set by
     * {@link KeyResolverRegistry.bindRead} for a read.
     *
     * @internal
     */
    schemaOf?: (path: string) => string | undefined,
    /**
     * Whether the registry is bound to a read
     * ({@link KeyResolverRegistry.bindRead}): a read bound through it
     * continues that one.
     *
     * @internal
     */
    read?: boolean,
    /**
     * Whether the records at `key.path` store `key.name` themselves (a
     * column, a relation), from the adapter's metadata: `resolve()`
     * refuses a resolver claiming such a key
     * (`featureUnsupported('key-resolver:overlap')`). `resolver` is the
     * claiming one (a key table resolver whose prefix is named like the
     * relation of its own rows reads those rows, say). Without it, a
     * resolver claiming a column serves it in its place.
     */
    isStored?: (key: PathKey, resolver: RESOLVER) => boolean,
};

/**
 * How a read plans its filter for {@link planKeyFilters}.
 */
export type KeyFilterOptions<CONTEXT> = {
    /**
     * The case policy of the read (`planCondition()`).
     */
    caseSensitive?: string[] | boolean,
    /**
     * How a query key reads: the relation path of its records, the key
     * and the resolver claiming it, or undefined (or no resolver) for a
     * column. Without it, no key is claimed.
     */
    resolve?: (name: string) => ResolvedKey<IKeyResolver<CONTEXT, any, any, any>> | undefined,
    /**
     * The context a resolver is asked in for the records at a relation
     * path.
     */
    context: (path: string) => CONTEXT,
    /**
     * Whether a relation path from the root is a to-many relation: a
     * condition a key resolver answers may not cross one. Without it,
     * no crossing is refused.
     */
    isToMany?: (path: string) => boolean,
};
