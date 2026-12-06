/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, ICondition } from '../parameter';
import type { MaybeAsync, ObjectLiteral } from '../types';
import type { KeyMount } from './mount/types';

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
     * The names the resolver serves, when it can name them: a closed set
     * of flat names, or every key below a prefix. Read by the overlap
     * checks (two resolvers of one schema serving one name) and by a
     * read without a fieldset, which refuses a name its records store
     * themselves. A resolver without it is only checked when a key is
     * read.
     */
    readonly keyMount?: KeyMount;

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
     *   is not null), and an absent record takes the verdict of the
     *   positive leaf for null (a null check and a membership listing
     *   null match it, a comparison does not), negated for a negated
     *   leaf.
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
     * Check the resolver once against the resolvers of the same schema
     * (this one included: those the schema declares, the adapter's and a
     * read's), in the adapter's context: when the adapter is constructed,
     * when a read adds resolvers, and the first time a read meets the
     * resolvers a schema declares. A fault (two resolvers serving one
     * key, say) is a server configuration fault, thrown as a typed
     * `AdapterError`. Without it, two resolvers claiming one key are only
     * refused when that key is read (`key-resolver:overlap`).
     */
    validate?(resolvers: readonly IKeyResolver<CONTEXT, any, any, any>[], context: CONTEXT): void;
}

/**
 * One batched load of a record read: what a resolver reads for the
 * records at the relation path the adapter asked it for, correlated on
 * their `reference`, the same shape for every adapter; a backend's load
 * extends it with what only it can run (a statement, a relation of
 * rows). A load without a read reads no rows and mounts with none (a
 * key computed from the record, say).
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
     * records selects its columns and drops them from the records again
     * after the loads, unless the fieldset picked them itself.
     */
    reference?: string | string[],
    /**
     * Columns of the records the resolver's mount reads without reading
     * rows (`first_name`, `last_name` for a computed `fullName`), each a
     * property of them (a dotted path is refused with
     * `featureUnsupported('key-load:requires')`): a read whose fieldset
     * narrows the records selects them too and drops them from the
     * records again after the loads, unless the fieldset picked them
     * itself.
     */
    requires?: string[],
    /**
     * Read the rows for the distinct references of the records, at once
     * or asynchronously; never called without references.
     */
    fetch?(referenceIds: unknown[]): MaybeAsync<ObjectLiteral[]>,
};

/**
 * What an adapter hands to `IKeyResolver.mount` for one load: the load,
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
     * hold. Undefined outside a round: every mount replaces.
     */
    round?: WeakSet<ObjectLiteral>,
};

/**
 * The key resolvers of an adapter by the name of the schema whose
 * records they serve (see `defineKeyResolvers()`).
 */
export type KeyResolverMap<RESOLVER = IKeyResolver<any, any, any, any>> = Readonly<Record<string, readonly RESOLVER[]>>;
