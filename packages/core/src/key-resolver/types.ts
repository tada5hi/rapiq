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
 * appears at and places the loads there.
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
     * The backend fragment of a filter leaf on a claimed key. A leaf the
     * resolver cannot express is refused with a typed `AdapterError`.
     * Without it, no filter reads the resolver's keys (a value fetched
     * from a remote source, say): the adapter refuses a filter leaf on
     * one with `AdapterError.keyResolverUnsupported('filters', key)`,
     * traced at the key, so it is answered with a 400.
     */
    filter?(key: SchemaKey, condition: ConditionPlan, context: CONTEXT): FRAGMENT;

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
 * The key resolvers of an adapter by the name of the schema whose
 * records they serve (see `defineKeyResolvers()`).
 */
export type KeyResolverMap<RESOLVER = IKeyResolver<any, any, any, any>> = Readonly<Record<string, readonly RESOLVER[]>>;

/**
 * How an adapter reads a query key: the relation path of the records it
 * belongs to and the key relative to them, and, when a resolver claims
 * it, the key of their schema and that resolver.
 */
export type ResolvedKey<RESOLVER = IKeyResolver> = {
    /**
     * The relation path of the records (`''` for the root).
     */
    path: string,
    /**
     * The key relative to those records.
     */
    name: string,
} & ({ key: SchemaKey, resolver: RESOLVER } | { key?: undefined, resolver?: undefined });

/**
 * A requested key paired with the resolver claiming it, at the relation
 * path of its records.
 */
export type KeyClaim<RESOLVER = IKeyResolver<any, any, any, any>> = {
    resolver: RESOLVER,
    key: SchemaKey,
    path: string,
};

/**
 * A reading of a query key: the relation path of the records it belongs
 * to and the key relative to them.
 */
export type KeyReading = {
    path: string,
    name: string,
};

export type KeyReadingOptions = {
    /**
     * Whether a dotted head of a key is a relation path of the query's
     * root (`user`, `role.users`). Default: never, so every key reads
     * at the root.
     */
    isRelationPath?: (path: string) => boolean,
};

export type ResolveKeyOptions<CONTEXT = unknown, RESOLVER = IKeyResolver> = KeyReadingOptions & {
    /**
     * The resolvers by the name of the schema whose records they serve.
     */
    resolvers: KeyResolverMap<RESOLVER>,
    /**
     * The context `IKeyResolver.has` is asked in for the records of a
     * relation path.
     */
    context: (path: string) => CONTEXT,
    /**
     * The name of the schema of the records a relation path reaches,
     * undefined for records without one. Without it the query carries
     * no schema information at all.
     */
    schemaOf?: (path: string) => string | undefined,
};

/**
 * Where the schema of the records of a relation path comes from: the
 * schema of the query's root records (or its name) and the registry the
 * relations resolve through.
 */
export type KeySchemaSource = {
    /**
     * The schema of the root records, or its name.
     */
    schema: Schema<any> | string,
    /**
     * The registry resolving the schema of a relation: without it only
     * the root has one.
     */
    registry?: SchemaRegistry,
};
