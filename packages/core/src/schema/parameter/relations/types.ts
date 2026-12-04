/*
 * Copyright (c) 2021-2022.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueKeys, SimpleResourceKeys } from '../../../types';
import type { KeyValidatableSchemaOptions, KeyValidator, KeyValidatorMany } from '../../types';

export type RelationsOptions<
    T extends Record<string, any> = Record<string, any>,
    CONTEXT = any,
> = KeyValidatableSchemaOptions<CONTEXT> & {
    allowed?: (SimpleResourceKeys<T> | KeyValueKeys<T>)[],
    /**
     * Relations included when the client sends no (or an empty)
     * relations input; any include of the client replaces them. Like
     * the other parameter defaults they are server-authored: they
     * bypass the `validate`/`validateMany` hooks (#1017) and count as
     * allowed, so a client may also include them explicitly. Declaring
     * a default without `allowed` makes the default the allow-list.
     * Entries are root relation names of this schema: a dotted path or
     * a `mapping` alias is refused when the schema is defined. Applies
     * to the root schema of a parse only.
     */
    default?: (SimpleResourceKeys<T> | KeyValueKeys<T>)[],
    includeParents?: boolean | string[] | string,
    // maps input name to local name
    mapping?: Record<string, string>,
    // set alternate value for relation key.
    pathMapping?: Record<string, string>,
    /**
     * Relations whose entries are a free-form map of named values rather
     * than records of a registered schema. Everything after `<relation>.`
     * is the key, dots included (`attributes.app.theme` names the key
     * `app.theme`), so the names need not be known up front. A key-value
     * relation is still a relation: it must be permitted like any other
     * (`allowed`, or a filters `relations` list) and passes the relation
     * hooks. Concrete keys reach this schema's own fields and filters
     * hooks as `<relation>.<key>`. Only relations of the root schema of
     * a query can be keyValue: reached from another root (`user.attributes`)
     * the relation is refused for every parameter, even when a registered
     * schema is mapped to it. A key-value relation can neither be sorted by
     * nor entered further (`include=attributes.x`).
     */
    keyValue?: (SimpleResourceKeys<T> | KeyValueKeys<T>)[],
    /**
     * Dynamic per-relation gate, e.g. an actor permission check.
     * Runs on the canonical relation name relative to this schema —
     * `include=client.realm` invokes the root schema's hook with
     * `client` and the client schema's hook with `realm`. Rejecting
     * a relation also drops every deeper relation reached through it.
     *
     * A relation is not a column, so there is nothing for an
     * `ICondition` answer to gate and it counts as a rejection.
     * Row-level narrowing of an included relation is tracked in #810.
     * Mutually exclusive with {@link RelationsOptions.validateMany}.
     */
    validate?: KeyValidator<CONTEXT>,
    /**
     * Batched form of {@link RelationsOptions.validate}: called once per
     * relation position with every relation this schema governs there.
     * A relation missing from the returned record is rejected.
     * Mutually exclusive with `validate`.
     */
    validateMany?: KeyValidatorMany<CONTEXT>,
};

/**
 * JSON-serializable snapshot of the relation constraints a schema
 * declares. `schemas` maps each allowed relation to the name of the
 * schema governing it (composed by {@link Schema.describe} via the
 * parent `schemaMapping`; an unmapped relation maps to itself,
 * mirroring registry resolution) — nested capabilities are looked up
 * on that schema's own description instead of being expanded inline.
 * The shape is uniform across schemas: a `null` allow-list was never
 * declared (fallback semantics apply; the targets cannot be
 * enumerated then, so `schemas` is `null` alongside it), an empty
 * array is an explicit "nothing" (with an empty `schemas` record).
 */
export type RelationsSchemaDescription = {
    /**
     * The effective allow-list: the declared one plus every
     * `default` entry.
     */
    allowed: string[] | null,
    /**
     * The declared default includes; `null` when none are declared.
     */
    default: string[] | null,
    /**
     * The declared key-value relations; `null` when none are declared.
     * A key-value relation has no governing schema, so it is absent from
     * `schemas`.
     */
    keyValue: string[] | null,
    schemas: Record<string, string> | null,
};
