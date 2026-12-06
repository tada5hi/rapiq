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
 * A key of a query read in the records it belongs to: `scope` is the
 * relation path of those records (`''` for the root, `user`,
 * `role.users`), `name` the key relative to them (`locale`,
 * `attributes.app.theme`).
 * Fieldset keys also carry optional exclusion and name suffix conditions
 * for loading; key resolution and filtering use only `scope` and `name`.
 */
export type ScopedKey = {
    /**
     * Relation path of the key.
     */
    scope: string,

    /**
     * Relative key to the scope.
     */
    name: string,

    /**
     * An exclusion (`-attributes.salary`): it subtracts from what the
     * scope loads, it never loads anything itself.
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
 * What a record read asks of one resolver.
 */
export type KeyLoadRequest = {
    /**
     * The keys of the fieldset the resolver claims, included and
     * excluded, in fieldset order.
     */
    keys: ScopedKey[],
    /**
     * The scopes the read returns without a fieldset: the root when the
     * request names no included field of it, an included relation when
     * the request names no included field of it (an exclusion narrows
     * nothing). A resolver loads there every name it serves as a closed
     * set; a scope only joined for a filter is never listed.
     */
    scopes: string[],
};

/**
 * The seam through which an adapter serves keys that are no columns of
 * the record: rows of a side table, computed values, ... An adapter asks
 * its resolvers whether one claims a key; a key nobody claims is a
 * column. Each backend fixes the generics once: the context it renders
 * in, the fragment a filter leaf becomes, the loads a record read runs
 * and what it hands to `mount` for one of them (e.g.
 * `IKeyResolver<SqlKeyContext, SqlKeyFragment, SqlKeyLoad[], KeyLoaded<SqlKeyLoad>>`).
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
     * The context lets a resolver tell which records a scope addresses
     * (the entity a relation path of the query reaches, say).
     */
    has(key: ScopedKey, context: CONTEXT): boolean;

    /**
     * The backend fragment of a filter leaf on a claimed key. A leaf the
     * resolver cannot express is refused with a typed `AdapterError`.
     * Without it, no filter reads the resolver's keys (a value fetched
     * from a remote source, say): the adapter refuses a filter leaf on
     * one with `AdapterError.keyResolverUnsupported('filters', key)`,
     * traced at the key, so it is answered with a 400.
     */
    filter?(key: ScopedKey, condition: ConditionPlan, context: CONTEXT): FRAGMENT;

    /**
     * Plan the batched loads a record read needs from the resolver,
     * empty when it needs none. Planning does not fetch any rows.
     */
    planLoads(request: KeyLoadRequest, context: CONTEXT): LOAD;

    /**
     * Write what one load read (`loaded`, in the shape the backend
     * defines) onto the records of its scope. A resolver may answer with
     * a Promise when mounting has to wait on an asynchronous answer; the
     * adapter awaits it before the records are read.
     */
    mount(entities: ObjectLiteral[], loaded: LOADED): MaybeAsync<void>;

    /**
     * Check the resolver's declaration once, when the adapter it is
     * handed to is constructed: `resolvers` is the adapter's whole list
     * (this one included), `context` the adapter's. A fault (two
     * resolvers serving one key of one owner, say) is a server
     * configuration fault, thrown as a typed `AdapterError`. Without it,
     * two resolvers claiming one key are only refused when that key is
     * read (`key-resolver:overlap`).
     */
    validate?(resolvers: readonly IKeyResolver<CONTEXT, any, any, any>[], context: CONTEXT): void;
}

/**
 * How an adapter reads a query key: the scoped key and the resolver
 * claiming it, if any.
 */
export type ResolvedKey<RESOLVER = IKeyResolver> = {
    key: ScopedKey,
    resolver: RESOLVER | undefined,
};

/**
 * A requested key paired with the resolver claiming it.
 */
export type KeyClaim<RESOLVER = IKeyResolver<any, any, any, any>> = {
    resolver: RESOLVER,
    key: ScopedKey,
};

export type ToScopedKeysOptions = {
    /**
     * Whether a dotted head of a key is a relation path of the query's
     * root (`user`, `role.users`). Default: never, so every key reads
     * at the root.
     */
    isRelationPath?: (path: string) => boolean,
};

export type ResolveKeyOptions<CONTEXT = unknown> = ToScopedKeysOptions & {
    /**
     * Passed to `IKeyResolver.has`.
     */
    context: CONTEXT,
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
