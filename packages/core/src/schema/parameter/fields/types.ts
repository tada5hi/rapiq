/*
 * Copyright (c) 2021-2022.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValidatableSchemaOptions, KeyValidator, KeyValidatorMany } from '../../types';
import type { FieldKeys, WildcardKeys } from '../../../types';

/**
 * The top-level column keys of a record: the keys `allowed` takes,
 * without the dotted ones. A column of any type qualifies, a JSON one
 * included.
 */
export type FieldsRequiredKeys<T extends Record<string, any>> = Exclude<FieldKeys<T>, `${string}.${string}`>;

export type FieldsOptions<
    T extends Record<string, any> = Record<string, any>,
    CONTEXT = any,
> = KeyValidatableSchemaOptions<CONTEXT> & {
    mapping?: Record<string, string>,
    /**
     * The names a client may request. A wildcard entry (`'attributes.*'`)
     * admits every key below its prefix, dots included, and the prefix
     * itself as a whole-prefix read (`fields=attributes`).
     */
    allowed?: (FieldKeys<T> | WildcardKeys<T>)[],
    default?: FieldKeys<T>[],
    /**
     * The columns of the record every read fetches, whatever the client
     * asked for: the root's, and those of each relation the query includes
     * whose schema declares them (`['realmId', 'clientId']`, the columns a
     * per-row authorization check reads). Each entry is one column name of
     * this record, never a dotted name, a wildcard, a relation or a
     * `mapping` alias.
     *
     * They are added to every level the projection narrows (one holding a
     * field at or below it); a level read whole holds them already. A
     * client exclusion does not remove one. The fields policy still decides what the client sees: one the
     * allow-list leaves out, or a hook denies, is fetched as an internal field
     * (`IField.internal`) and removed by the post-fetch pass of the field
     * conditions; a condition a hook answers applies as for any field.
     */
    required?: FieldsRequiredKeys<T>[],
    /**
     * Dynamic per-field gate, e.g. an actor permission check.
     * Runs once per field against the schema that governs it (the
     * target schema for dotted keys): every client-requested field,
     * every field the schema expands into the projection (`default` or
     * `allowed`), whose rejection drops it silently, and for a
     * whole-prefix read (`fields=attributes`, with `'attributes.*'`
     * allowed) the wildcard name `attributes.*` once.
     *
     * Answering with an `ICondition` keeps the field and marks it
     * visible only on rows satisfying that condition. The condition is
     * carried on the resulting `Field` node and never narrows the row
     * set. Mutually exclusive with {@link FieldsOptions.validateMany}.
     */
    validate?: KeyValidator<CONTEXT>,
    /**
     * Batched form of {@link FieldsOptions.validate}: called once per
     * relation position with every field this schema governs there
     * (requested or expanded from the schema), so an authorization
     * policy can be compiled once instead of once per field. A field missing from the returned
     * record is rejected. Mutually exclusive with `validate`.
     */
    validateMany?: KeyValidatorMany<CONTEXT>,
};

/**
 * JSON-serializable snapshot of the fields constraints a schema
 * declares. The shape is uniform across schemas: a `null` constraint
 * was never declared (fallback semantics apply); an empty array is an
 * explicit "nothing".
 */
export type FieldsSchemaDescription = {
    default: string[] | null,
    allowed: string[] | null,
    required: string[] | null,
};
