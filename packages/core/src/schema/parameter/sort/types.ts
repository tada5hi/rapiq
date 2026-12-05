/*
 * Copyright (c) 2021-2022.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    SimpleKeys,
    SimpleResourceKeys,
    WildcardKeys,
} from '../../../types';
import type { SortDirection } from './constants';
import type { KeyValidatableSchemaOptions, KeyValidator, KeyValidatorMany } from '../../types';



export type SortsOptionDefault<T extends Record<string, any>> = {
    [K in SimpleKeys<T>]?: `${SortDirection}`
};

export type SortsOptions<
    T extends Record<string, any> = Record<string, any>,
    CONTEXT = any,
> = KeyValidatableSchemaOptions<CONTEXT> & {
    /**
     * The keys a client may sort by. A wildcard entry (`'attributes.*'`)
     * admits every key below its prefix, dots included.
     */
    allowed?: (SimpleKeys<T> | WildcardKeys<T>)[],
    mapping?: Record<string, string>,
    default?: SortsOptionDefault<T>,
    /**
     * Check requested sort keys against the schema-level `indexes`
     * declaration: they must form a leftmost prefix of one index,
     * in order; directions are ignored.
     */
    indexed?: boolean,
    /**
     * Dynamic per-sort-key gate, e.g. an actor permission check.
     * Runs once per client-requested sort key against the schema that
     * governs it (the target schema for dotted keys), before the index
     * policy is applied. Schema defaults bypass the hook.
     *
     * An ordering is not a row set, so there is no value for an
     * `ICondition` answer to hide and it counts as a rejection.
     * Mutually exclusive with {@link SortsOptions.validateMany}.
     */
    validate?: KeyValidator<CONTEXT>,
    /**
     * Batched form of {@link SortsOptions.validate}: called once per
     * relation position with every sort key this schema governs there.
     * A key missing from the returned record is rejected.
     * Mutually exclusive with `validate`.
     */
    validateMany?: KeyValidatorMany<CONTEXT>,
    /**
     * Relations a sort key may traverse (e.g. `author` for
     * `author.id`), checked per hop against the schema governing that
     * hop. Defaults to `relations.allowed` of the same schema and may
     * differ from it. Undeclared on both: every relation is permitted
     * unless the schema is strict.
     */
    relations?: SimpleResourceKeys<T>[],
};

/**
 * JSON-serializable snapshot of the sort constraints a schema
 * declares. The shape is uniform across schemas: a `null`
 * constraint was never declared (fallback semantics apply); an empty
 * array is an explicit "nothing".
 */
export type SortsSchemaDescription = {
    allowed: string[] | null,
    default: Record<string, `${SortDirection}`> | null,
    indexed: boolean,
    relations: string[] | null,
};

/**
 * @deprecated use {@link SortsOptions}. Removed in 3.0.
 */
export type SortOptions<
    T extends Record<string, any> = Record<string, any>,
    CONTEXT = any,
> = SortsOptions<T, CONTEXT>;

/**
 * @deprecated use {@link SortsOptionDefault}. Removed in 3.0.
 */
export type SortOptionDefault<T extends Record<string, any>> = SortsOptionDefault<T>;

/**
 * @deprecated use {@link SortsSchemaDescription}. Removed in 3.0.
 */
export type SortSchemaDescription = SortsSchemaDescription;

// eslint-disable-next-line @tada5hi/no-reexport-shims -- Preserve the merged public value and type alias.
export type { SortSchema } from './deprecated';
