/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DrizzleKeyValueHydrate, DrizzleKeyValueSource } from '../key-value';
import type { IMetadata } from '../metadata';
import type { Provider, ProviderOptions } from '../provider';

/**
 * A drizzle relational `where` filter object: an untyped record by
 * construction, since the adapter emits plain objects and never
 * imports drizzle's generated types.
 */
export type Where = Record<string, any>;

/**
 * The subset of a relational `findMany` config object rapiq
 * populates. Assignable to `db.query.<table>.findMany(...)`'s
 * argument; bind the concrete config type through
 * {@link DrizzleAdapter}'s type parameter to keep the call site
 * checked.
 */
export type FindManyConfig = {
    where?: Where,
    columns?: Record<string, boolean>,
    with?: Record<string, any>,
    orderBy?: Record<string, 'asc' | 'desc'>,
    limit?: number,
    offset?: number,
};

// -----------------------------------------------------------

export type FiltersAdapterOptions = {
    /**
     * Field keys whose comparisons (eq/ne/in/nin and the anchored
     * operators) stay case-sensitive instead of the case-insensitive
     * default.
     * Typically forwarded from a schema's `filters.caseSensitive`.
     */
    caseSensitive?: string[] | boolean,
};

export type DrizzleAdapterOptions = {
    /**
     * Dialect the emitted config will execute against, or an explicit
     * capability preset. Decides whether `ilike` may be emitted and
     * whether LIKE operands can be escaped; a wrong answer breaks
     * case-insensitive filters, so there is no default to guess.
     */
    provider: `${Provider}` | ProviderOptions,

    /**
     * Table metadata: which paths are relations, which of those are
     * to-many, which columns can hold null and which hold strings.
     * Build it with `defineMetadata()`.
     *
     * Required: the adapter is bound to one table anyway, and every
     * one of these facts changes what a correct drizzle filter looks
     * like. Guessing them produces wrong result sets, not graceful
     * degradation.
     */
    metadata: IMetadata,

    /**
     * Field keys whose equality (eq/ne/in/nin) and anchored
     * (startsWith/endsWith/contains) comparisons stay
     * case-sensitive instead of the case-insensitive default, e.g.
     * identifier or token columns; `true` opts every field out.
     * Typically forwarded from a schema's `filters.caseSensitive`
     * list.
     */
    caseSensitive?: string[] | boolean,

    /**
     * Key-value side tables serving keys of their owner table, at the
     * root and at every relation path targeting it; one list serves
     * every adapter. See `DrizzleKeyValueSource`.
     */
    keyValueSources?: DrizzleKeyValueSource[],
};

// -----------------------------------------------------------

export type ExecuteOptions<CONFIG extends FindManyConfig = FindManyConfig> = {
    /**
     * Application-owned baseline config, e.g. a tenant or
     * authorization scope. The rapiq `where` is **conjoined** with
     * `base.where`, never substituted for it; every other baseline
     * key survives unless the query produces one itself.
     */
    base?: CONFIG,

    /**
     * Per-call override of the adapter-level `caseSensitive` option.
     */
    caseSensitive?: string[] | boolean,
};

export type DrizzleAdapterOutput<CONFIG extends FindManyConfig = FindManyConfig> = {
    /**
     * The config object to hand to `db.query.<table>.findMany()`.
     */
    config: CONFIG,

    /**
     * The pagination applied from the query (schema-clamped), e.g.
     * for the response meta block. Deliberately echoes the query
     * alone, matching the other adapters: a baseline `limit`/`offset`
     * and the impossible-root `limit: 0` cap are config concerns, not
     * something a meta block should report.
     */
    pagination: {
        limit: number | undefined,
        offset: number | undefined,
    },

    /**
     * Mount the key-value names and relations the query loads onto the
     * records `findMany(config)` returned, in place. A no-op without
     * `keyValueSources`; synchronous unless a key-value relation
     * carries an asynchronous key gate, so `await` it when gates may be
     * async.
     */
    hydrate: DrizzleKeyValueHydrate,
};



export type SelectionNode = {
    /**
     * Scalar field names picked at this level.
     */
    picks : Set<string>,

    children : Map<string, SelectionNode>,

    /**
     * Gate-operand columns (`Field.condition` reads, rapiq#830) forced
     * into the selection at this level. Selected like picks, but never
     * counted for the include-narrowing veto (#847): behind a whole
     * relation the hydration covers them anyway.
     */
    operands : Set<string>,

    /**
     * Explicitly requested through `relations`: hydrated as a whole
     * record unless direct `<relation>.<field>` picks exist — those
     * narrow it to the fieldset (#847), matching the
     * `@rapiq/adapter-memory` projection contract.
     */
    whole : boolean,

    /**
     * Served key-value names picked at this level: they narrow the
     * level like picks, but are read from a source relation instead of
     * being selected as columns.
     */
    served : Set<string>,

    /**
     * The config of a key-value source relation, emitted verbatim.
     */
    args? : Record<string, any>,

    /**
     * A pick exists somewhere in this subtree, so the level is
     * projected sparsely (`columns`) instead of wholly.
     */
    refined : boolean,
};

/**
 * A key-value source relation to load under a scope.
 *
 * @experimental the key-value input of `buildSelection`; may change in
 * a minor release.
 */
export type SelectionKeyValueLoad = {
    /**
     * The scope (`''` = the root) whose entities own the rows.
     */
    scope: string,
    /**
     * The source relation.
     */
    relation: string,
    /**
     * Its `with` config (`where`), or `true`.
     */
    args: Record<string, any> | true,
    /**
     * Columns to force into a selection of the relation the query
     * requests itself.
     */
    fields: string[],
};

/**
 * The key-value sources a selection loads for (see `buildSelection`).
 *
 * @experimental may change in a minor release.
 */
export type SelectionKeyValue = {
    /**
     * The scope a served field key is read in (`''` = the root, also
     * for a key of a key-value relation), undefined for any other key.
     */
    scopeOf: (name: string) => string | undefined,
    loads: SelectionKeyValueLoad[],
};

export type Selection = {
    columns?: Record<string, boolean>,
    with?: Record<string, any>,
};
