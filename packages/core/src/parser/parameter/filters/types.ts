/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Relations } from '../../../parameter';
import type {
    FieldType,
    FiltersSchema,
    ResolutionScope,
    Schema,
} from '../../../schema';
import type { ObjectLiteral } from '../../../types';

import type { IIssueCollector } from '../../issue';
import type { FiltersResiduals } from './residual';

export type FiltersParseOptions<
    RECORD extends ObjectLiteral = ObjectLiteral,
> = {
    relations?: Relations,
    schema?: string | Schema<RECORD> | FiltersSchema<RECORD>,
    /**
     * `false` keeps the operand of an untyped field as the text the wire
     * carried instead of reading it by the scalar grammar (the simple
     * and expression dialects); the `null` literal stays the null check.
     * Defaults to `true`.
     */
    coerce?: boolean,
    /**
     * Field types for a parse that names no schema, keyed like
     * `Schema.types` (an exact key, or a wildcard entry
     * `'<prefix>.*'`): the value of a typed key is cast or refused as
     * under a schema, every other key passes untyped, and no key rule
     * is added. Accepts `schema.types`. Throws together with `schema`
     * (`SCHEMA_OPTIONS_CONFLICT`).
     *
     * Honored by the simple and mongo dialects. The expression dialect
     * REFUSES it (`SCHEMA_OPTION_UNSUPPORTED`): without a schema it
     * resolves no key at all, and resolving them for the types would
     * add key rules.
     */
    types?: Record<string, FieldType>,
    /**
     * Throw on a key resolution failure instead of dropping the key.
     * Honored by the simple and mongo dialects. The expression dialect
     * IGNORES it and always throws: an expression cannot be partially
     * reinterpreted safely — pruning a leaf inside `or(...)` would
     * change the compound's meaning rather than narrow it.
     */
    throwOnFailure?: boolean,
    strict?: boolean,
    context?: unknown,
    /**
     * The owner residuals of the parse this call belongs to. The query
     * parser hands one to its filters parser so its own relation pruning
     * tells them apart; a standalone parse records into its own. Not
     * meant to be set by an application.
     */
    residuals?: FiltersResiduals,
};

export type FiltersValidationOptions = {
    /**
     * Trace of the enclosing parse.
     */
    issueCollector?: IIssueCollector,
    /**
     * Call-time failure-policy override, taking precedence over the filters
     * sub-schema's own setting exactly like everywhere else
     * (`throwOnFailure ?? schema.throwOnFailure ?? false`). Without it a leaf
     * rejection would be the one violation a call-time override cannot
     * govern.
     *
     * Deliberately NOT the resolving scope's effective policy: the expression
     * dialect forces its scope to throw because an expression cannot be
     * partially reinterpreted, and that says nothing about whether a policy
     * hook declining a leaf should fail the request.
     */
    throwOnFailure?: boolean,
    /**
     * Absolute path prefix carried through nested filter values.
     */
    path?: string[],
    /**
     * The resolution scope the tree was parsed in. With it, the `schema`
     * argument of the validation call is ignored (the scope's schema is the
     * root), and every leaf is judged by the filters `validate` hook of the
     * schema that owns its field, under the field relative to that schema
     * (a key below a wildcard prefix stays with the record under the full
     * name, an array element under the column-prefixed path), and, for a leaf the root
     * does not own, by the root schema's hook under its full path. A
     * replacement is placed back at the leaf's position. Without it, the
     * `schema` argument's hook judges every leaf as written.
     */
    scope?: ResolutionScope<'filters', any>,
    /**
     * Where the preserved residuals an owner schema's hook attached are
     * recorded, for the relation pruning of the same parse
     * ({@link FiltersResiduals}). Without it they are not told apart from
     * a root hook's residual.
     */
    residuals?: FiltersResiduals,
    /**
     * The leaf values are native values of the input document, not
     * wire text (the mongo dialect): a `json` field's string operand
     * is kept as given (see `FilterValueCastOptions.native`).
     */
    native?: boolean,
    /**
     * Refuse a leaf value its field type would have to convert, instead
     * of converting it (see `FilterValueCastOptions.strict`).
     */
    typesStrict?: boolean,
};
