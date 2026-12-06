/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, ICondition } from '../parameter';
import type { Schema, SchemaRegistry } from '../schema';
import type { MaybeAsync, ObjectLiteral } from '../types';

/**
 * A key of a query read in the records it belongs to, relative to their
 * schema: `schema` names the schema of those records (`user`), `name` is
 * the key relative to them (`locale`, `attributes.app.theme`). A key of
 * the root (`locale`) and of a relation (`user.locale` of an item) whose
 * records share one schema is one key, so one resolver serves both.
 * Where the records sit in the query (the relation path) is the
 * adapter's business.
 *
 * Fieldset keys also carry optional exclusion and name suffix conditions
 * for loading; key resolution and filtering use only `schema` and
 * `name`.
 */
export type SchemaKey = {
    /**
     * The name of the schema of the records the key belongs to.
     */
    schema: string,

    /**
     * The key relative to those records.
     */
    name: string,

    /**
     * An exclusion (`-attributes.salary`): it subtracts from what the
     * records load, it never loads anything itself.
     */
    excluded?: boolean,

    /**
     * Which suffixes after `<name>.` a whole-prefix read
     * (`fields=attributes`, `Field.nameSuffixCondition`) returns: a
     * condition whose leaves name `ITSELF`, one suffix (`department` for
     * `attributes.department`). Keys the request names were judged at
     * parse time. The consumer's post-fetch pass hides the suffixes
     * failing it; a resolver must not drop a key by it that the pass
     * keeps (a case-insensitive collation or `LIKE` would), so the
     * built-in ones load every key.
     */
    nameSuffixCondition?: ICondition,
};

/**
 * What a record read asks of one resolver for the records at one
 * relation path: the adapter asks once per path the resolver's schema
 * appears at and places the loads there. The loads of two paths read
 * separately (one `fetch` per path): no load batches the records of two
 * paths of one schema.
 */
export type KeyLoadRequest = {
    /**
     * The keys of the fieldset the resolver claims at the path, included
     * and excluded, in fieldset order.
     */
    keys: SchemaKey[],
    /**
     * Whether the records at the path are read without a fieldset: the
     * root when the request names no included field of it, an included
     * relation when the request names no included field of it (an
     * exclusion narrows nothing). A resolver loads there every name it
     * serves as a closed set; a relation only joined for a filter is
     * never read whole.
     */
    whole: boolean,
};

/**
 * The seam through which an adapter serves keys that are no columns of
 * the record: rows of a side table, computed values, ... A resolver is
 * registered under the name of the schema whose records it serves
 * ({@link KeyResolverMap}); an adapter asks the resolvers of a key's
 * schema whether one claims the key, and a key nobody claims is a
 * column. Each backend fixes the generics once: the context it renders
 * in, the fragment a filter leaf becomes, the loads a record read runs
 * and what it hands to `mount` for one of them (e.g.
 * `IKeyResolver<SqlKeyContext, SqlKeyFragment, SqlKeyLoad[], KeyLoaded<SqlKeyLoad>>`).
 * The context of a key or a load carries the relation path of its
 * records, for the rare resolver rendering against it.
 *
 * A claimed key is only known once loaded, after the record was read,
 * so an adapter refuses it for a sort, a group, an aggregate and as an
 * operand of a field's condition, and it is no relation to include
 * (`assertKeyUsage()`).
 */
export interface IKeyResolver<
    CONTEXT = unknown,
    FRAGMENT = unknown,
    LOAD = unknown,
    LOADED = unknown,
> {
    /**
     * Whether the resolver serves `key`; `false` leaves it a column.
     */
    has(key: SchemaKey, context: CONTEXT): boolean;

    /**
     * The condition on the records of the key's schema a filter leaf on
     * a claimed key stands for (`gte('age', 18)` for `isAdult` `eq`
     * `true`), the same for every adapter; `plan.field` is the key
     * relative to its records. The adapter asks it before it plans the
     * filter, places the answer at the key's relation path (`user.age >=
     * 18` for `user.isAdult`) and renders it like any other filter:
     *
     * - The leaf arrives positive: for `ne`, `nin` and a `not()` around
     *   a leaf the adapter negates the answer with `not()`, the
     *   null-inclusive complement.
     * - The answer is compared by the case policy of the key, not that
     *   of the columns it reads.
     * - An empty `and()` stands for every record, an empty `or()` for
     *   none.
     * - A key of a related record that does not exist is null, like a
     *   column: the answer only holds on records that exist (their `id`
     *   is not null), and a negated leaf matches an absent record.
     * - Its fields are columns of the key's records, or of records
     *   reached through to-one relations; a field reading a claimed key
     *   or crossing a to-many relation, and a condition of the
     *   application's own class, are a server configuration fault
     *   (`featureUnsupported('filters:key-resolver-condition')`), as is
     *   an answer that is no condition.
     *
     * `undefined` leaves the leaf to {@link filter}, or, without it,
     * refuses it like a key without either.
     */
    condition?(key: SchemaKey, plan: ConditionPlan, context: CONTEXT): ICondition | undefined;

    /**
     * The backend fragment a filter leaf on a claimed key renders as
     * (the correlated `exists` of a key table, say), for a leaf
     * {@link condition} did not answer: it reads `negated` itself. A leaf
     * the resolver cannot express is refused with a typed
     * `AdapterError`; an answer that is no fragment of the adapter is
     * refused with `featureUnsupported('filters:key-resolver-fragment')`.
     * Without either, no filter reads the resolver's keys (a value
     * fetched from a remote source, say): the adapter refuses a filter
     * leaf on one with `AdapterError.keyResolverUnsupported('filters',
     * key)`, traced at the key, so it is answered with a 400.
     */
    filter?(key: SchemaKey, plan: ConditionPlan, context: CONTEXT): FRAGMENT;

    /**
     * Plan the batched loads a record read needs from the resolver for
     * the records of one relation path, empty when it needs none. The
     * adapter places them at that path; planning does not fetch any
     * rows.
     */
    planLoads(request: KeyLoadRequest, context: CONTEXT): LOAD;

    /**
     * Write what one load read (`loaded`, in the shape the backend
     * defines) onto the records it was planned for. A resolver may
     * answer with a Promise when mounting has to wait on an asynchronous
     * answer; the adapter awaits it before the records are read.
     */
    mount(entities: ObjectLiteral[], loaded: LOADED): MaybeAsync<void>;

    /**
     * Check the resolver's declaration once against the resolvers
     * registered under the same schema (this one included), in the
     * adapter's context: when the adapter is constructed, and for a read
     * adding resolvers of its own. A fault (two resolvers serving one key,
     * say) is a server configuration fault, thrown as a typed
     * `AdapterError`. Without it, two resolvers claiming one key are only
     * refused when that key is read (`key-resolver:overlap`).
     */
    validate?(resolvers: readonly IKeyResolver<CONTEXT, any, any, any>[], context: CONTEXT): void;
}

/**
 * A key computed from the columns of its records (see `computedKey()`).
 */
export type ComputedKeyOptions<RECORD extends ObjectLiteral = ObjectLiteral> = {
    /**
     * The key (`fullName`), or `'<prefix>.*'` for a map of keys below
     * `prefix`.
     */
    name: string,
    /**
     * The columns of the records `compute` reads, read with them and
     * dropped again when the request did not ask for them.
     */
    requires?: string[],
    /**
     * The value of the key for a record; for a prefix name the map of
     * its keys (`{ contact, label }`).
     */
    compute(record: RECORD): unknown,
    /**
     * The condition on the columns of the records a filter leaf on the
     * key stands for (`plan.field`: the key relative to its records),
     * the same for every adapter: `isAdult` `eq` `true` stands for
     * `gte('age', 18)`. Keep it consistent with `compute`: a filter
     * never reads the computed value. The rules of
     * `IKeyResolver.condition` apply: the leaf arrives positive and the
     * adapter negates the answer, the case policy is the key's, an empty
     * `and()` stands for every record and an empty `or()` for none, an
     * absent related record is null, and the fields stay on the
     * records or their to-one relations. `undefined` for a leaf the key
     * cannot express: it is refused (`filters:key-resolver`, a 400).
     * Without it no filter reads the key.
     */
    filter?(plan: ConditionPlan): ICondition | undefined,
};

/**
 * A key read from another source (see `remoteKey()`).
 */
export type RemoteKeyOptions = {
    /**
     * The key (`temperature`), or `'<prefix>.*'` for a map of keys
     * below `prefix`.
     */
    name: string,
    /**
     * The column, or columns, of the records the key is read for.
     * Default: `id`, on every adapter; a record identified otherwise (a
     * composite primary key, say) names its columns.
     */
    reference?: string | string[],
    /**
     * The value of the key per reference, for the distinct references of
     * the records of one relation path (values for one column, one
     * object per distinct combination for several, the very instances
     * the map is read with); for a prefix name a map of its keys per
     * reference. Never called without references.
     */
    fetch(references: unknown[]): MaybeAsync<Map<unknown, unknown>>,
};

export type ComputedKey<RECORD extends ObjectLiteral = ObjectLiteral> = Readonly<ComputedKeyOptions<RECORD> & {
    kind: 'computed',
}>;

export type RemoteKey = Readonly<RemoteKeyOptions & {
    kind: 'remote',
}>;

/**
 * A key declared independently of any adapter (`computedKey()`,
 * `remoteKey()`): every adapter interprets it, registered next to the
 * low-level resolvers in the same map.
 */
export type KeyDeclaration = ComputedKey<any> | RemoteKey;

/**
 * The key resolvers of an adapter, and the keys declared for it, by the
 * name of the schema whose records they serve (see
 * `defineKeyResolvers()`).
 */
export type KeyResolverMap<RESOLVER = IKeyResolver<any, any, any, any>> = Readonly<Record<string, readonly (RESOLVER | KeyDeclaration)[]>>;

/**
 * A key of the records at a relation path: the path (`''` for the root)
 * and the key relative to those records.
 */
export type PathKey = {
    path: string,
    name: string,
};

/**
 * How an adapter reads a query key: the relation path of the records it
 * belongs to and the key relative to them, and, when a resolver claims
 * it, the key of their schema and that resolver.
 */
export type ResolvedKey<RESOLVER = IKeyResolver> = PathKey & (
    { key: SchemaKey, resolver: RESOLVER } |
    { key?: undefined, resolver?: undefined }
);

/**
 * A requested key paired with the resolver claiming it, at the relation
 * path of its records.
 */
export type KeyClaim<RESOLVER = IKeyResolver<any, any, any, any>> = {
    resolver: RESOLVER,
    key: SchemaKey,
    path: string,
};

export type ResolveKeyOptions<CONTEXT = unknown, RESOLVER = IKeyResolver> = {
    /**
     * The resolvers by the name of the schema whose records they serve.
     */
    resolvers: Readonly<Record<string, readonly RESOLVER[]>>,
    /**
     * The context `IKeyResolver.has` is asked in for the records of a
     * relation path.
     */
    context: (path: string) => CONTEXT,
    /**
     * The name of the schema of the records a relation path reaches,
     * undefined for records without one (see `querySchemaLookup()`).
     */
    schemaOf: (path: string) => string | undefined,
    /**
     * Whether a dotted head of a key is a relation path of the query's
     * root (`user`, `role.users`). Default: never, so every key reads
     * at the root.
     */
    isRelationPath?: (path: string) => boolean,
};

/**
 * The schema a query was parsed against: the schema object of its root
 * records, registered or not (its name, if it has one, names their
 * schema; its `schemaMapping` maps their relations), and the registry
 * the related schemas resolve through.
 *
 * @internal
 */
export type QuerySchemaStamp = {
    schema: Schema<any>,
    registry: SchemaRegistry,
};
