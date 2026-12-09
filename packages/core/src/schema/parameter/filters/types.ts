/*
 * Copyright (c) 2021-2022.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, IFilter } from '../../../parameter';
import type {
    ArrayKeys,
    MaybeAsync,
    ObjectLiteral,
    SimpleArrayLeafKeys,
    SimpleKeys,
    SimpleResourceKeys,
    WildcardKeys,
} from '../../../types';
import type { IndexedMode } from '../../indexes';
import type { BaseSchemaOptions } from '../../types';

/**
 * Per-leaf filter validation hook. The return value decides the leaf's fate:
 * return the input filter to accept it, another condition to replace it, or
 * `undefined` to reject it. The replacement may be any `ICondition`,
 * including a compound (`and(...)`/`or(...)`), so a single authorization
 * decision like "you may filter on realm_id, but only within your realms"
 * can stay attached to the leaf that triggered it. An inspect-only hook
 * must therefore end with `return input` — a bare block body would reject
 * every filter. The result may also be a Promise of any of those values;
 * resolving it requires the `parseAsync()` / `decodeAsync()` /
 * `encodeAsync()` entry points.
 *
 * The second argument is the value passed to `parse()` / `decode()` via
 * the `context` option (`undefined` when the caller supplied none), so a
 * shared schema can make per-request decisions (e.g. actor permissions).
 */
export type Validator<CONTEXT = any> = (
    input: IFilter,
    context: CONTEXT,
) => MaybeAsync<ICondition | undefined>;

export type FiltersOptions<
    T extends ObjectLiteral = ObjectLiteral,
    CONTEXT = any,
> = BaseSchemaOptions & {
    mapping?: Record<string, string>,
    /**
     * The keys a client may filter by. A wildcard entry (`'attributes.*'`)
     * admits every key below its prefix, dots included.
     */
    allowed?: (SimpleKeys<T> | WildcardKeys<T>)[],
    default?: ICondition,
    validate?: Validator<CONTEXT>,
    /**
     * Field keys whose equality (eq/ne/in/nin) and anchored
     * (startsWith/endsWith/contains) comparisons stay
     * case-sensitive instead of the case-insensitive default —
     * e.g. identifier or token columns. Keys are resolved names
     * (after mapping), matching the entries of `allowed`.
     */
    caseSensitive?: SimpleKeys<T>[],
    /**
     * Check parsed filter trees against the schema-level `indexes`
     * declaration: `true`/`'anchor'` requires one index-leading
     * conjunct per AND group, `'cover'` full prefix coverage.
     */
    indexed?: boolean | IndexedMode,
    /**
     * Relations a filter key may traverse (e.g. `author` for
     * `author.id`), checked per hop against the schema governing that
     * hop. Defaults to `relations.allowed` of the same schema and may
     * differ from it: a relation can be filterable without being
     * includable, and the reverse. Undeclared on both: every relation
     * is permitted unless the schema is strict. A JSON array column
     * named like a registered schema belongs in {@link arrays}; listing
     * it here instead keeps working, listing it in both is refused.
     */
    relations?: (SimpleResourceKeys<T> | SimpleArrayLeafKeys<T>)[],
    /**
     * JSON array columns an array operator (`size`, `elemMatch`, `all`)
     * may target. A target that is neither a relation nor listed here is
     * refused (`keyNotAllowed`). Undeclared: every non-relation target is
     * permitted unless the schema is strict; `[]` refuses them all. A
     * listed name is an array column, never a relation, even when a
     * registered schema shares its name. The interior of an array
     * operator on such a column is an element scope: dotted keys are
     * opaque element sub-paths and never reach a relation. A name the
     * schema also declares a relation (`relations.allowed`, `default`,
     * {@link relations} or `schemaMapping`) is refused with a
     * `SchemaError` at definition time.
     */
    arrays?: ArrayKeys<T>[],
    /**
     * Field keys whose filter values are strings. The URL dialects
     * apply no scalar coercion to their values: `007` stays the
     * string '007' instead of the number 7, and `null`, `true` and
     * `false` stay text. In the expression dialect the bare `null`
     * literal still reads as null, so a null check stays expressible
     * there; the simple (bracket) dialect has no unquoted null for
     * these fields. Keys are resolved names (after mapping), matching
     * the entries of `allowed`, and each schema declares its own:
     * `author.name` is governed by the related schema's list.
     */
    strings?: SimpleKeys<T>[],
};

/**
 * JSON-serializable snapshot of the filter constraints a schema
 * declares. Only the consumer-facing vocabulary is exposed — the
 * `default` condition is a server-injected baseline, not something
 * a client can send, so it is deliberately absent. The shape is
 * uniform across schemas: a `null` allow-list was never declared
 * (fallback semantics apply); an empty array is an explicit
 * "nothing".
 */
export type FiltersSchemaDescription = {
    allowed: string[] | null,
    caseSensitive: string[] | null,
    indexed: IndexedMode | false,
    relations: string[] | null,
    arrays: string[] | null,
    strings: string[] | null,
};
