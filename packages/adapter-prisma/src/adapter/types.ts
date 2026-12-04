/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { PrismaKeyValueHydrate, PrismaKeyValueSource } from '../key-value';
import type { IMetadata, ModelInput } from '../metadata';
import type { Provider, ProviderOptions } from '../provider';

/**
 * A prisma `where` input: an untyped record by construction, since
 * the adapter emits plain objects and never imports prisma's
 * generated types.
 */
export type Where = Record<string, any>;

/**
 * The subset of a `findMany` argument object rapiq populates.
 * Assignable to the generated `Prisma.<Model>FindManyArgs`; bind that
 * type through {@link PrismaAdapter}'s type parameter to keep the
 * call site checked.
 */
export type Args = {
    where?: Where,
    select?: Record<string, any>,
    include?: Record<string, any>,
    orderBy?: Record<string, any>[],
    take?: number,
    skip?: number,
};

// -----------------------------------------------------------

export type FiltersAdapterOptions = {
    /**
     * Field keys whose equality (eq/ne/in/nin) and anchored
     * (startsWith/endsWith/contains) comparisons stay
     * case-sensitive instead of the case-insensitive default.
     * Typically forwarded from a schema's `filters.caseSensitive`.
     */
    caseSensitive?: string[] | boolean,
};

export type PrismaAdapterExplicitOptions = {
    /**
     * Datasource provider of the targeted prisma client, or an
     * explicit capability preset. Decides whether
     * `mode: 'insensitive'` may be emitted; a wrong answer is a
     * prisma validation error on every case-insensitive filter, so
     * there is no default to guess.
     */
    provider: `${Provider}` | ProviderOptions,

    /**
     * Model metadata: which paths are relations, which of those are
     * to-many, which columns can hold null and which hold strings.
     * Build it from a prisma datamodel with `defineMetadata()`.
     *
     * Required: the adapter is bound to one model anyway, and every
     * one of these facts changes what a valid prisma filter looks
     * like. Guessing them produces runtime validation errors, not
     * graceful degradation.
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
     * Key-value side tables serving keys of their owner model, at the
     * root and at every relation path targeting it; one list serves
     * every adapter. See `PrismaKeyValueSource`.
     */
    keyValueSources?: PrismaKeyValueSource[],
};

/**
 * The client-bound shape: metadata and provider are read off the
 * client (its runtime datamodel and active provider), so a model
 * delegate is all it takes:
 *
 * ```typescript
 * new PrismaAdapter({ model: prisma.user })
 * ```
 *
 * The client resolves from the delegate's runtime backref; pass it
 * explicitly when the model is a plain name, and any of `provider`
 * or `metadata` to override the derived value. These reads use
 * private but long-stable client internals, verified against real
 * generated clients by the engine suite;
 * {@link PrismaAdapterExplicitOptions} stays the private-API-free
 * path.
 */
export type PrismaAdapterClientOptions = {
    model: ModelInput,

    client?: object,

    provider?: `${Provider}` | ProviderOptions,

    metadata?: IMetadata,

    /**
     * Field keys whose equality (eq/ne/in/nin) and anchored
     * (startsWith/endsWith/contains) comparisons stay
     * case-sensitive instead of the case-insensitive default;
     * `true` opts every field out.
     */
    caseSensitive?: string[] | boolean,

    /**
     * Key-value side tables serving keys of their owner model, at the
     * root and at every relation path targeting it; one list serves
     * every adapter. See `PrismaKeyValueSource`.
     */
    keyValueSources?: PrismaKeyValueSource[],
};

export type PrismaAdapterOptions =    PrismaAdapterExplicitOptions |
    PrismaAdapterClientOptions;

// -----------------------------------------------------------

export type ExecuteOptions<ARGS extends Args = Args> = {
    /**
     * Application-owned baseline arguments, e.g. a tenant or
     * authorization scope. The rapiq `where` is **conjoined** with
     * `base.where`, never substituted for it; every other baseline
     * key survives unless the query produces one itself.
     */
    base?: ARGS,

    /**
     * Per-call override of the adapter-level `caseSensitive` option.
     */
    caseSensitive?: string[] | boolean,
};

export type PrismaAdapterOutput<ARGS extends Args = Args> = {
    /**
     * The argument object to hand to `prisma.<model>.findMany()`.
     */
    args: ARGS,

    /**
     * The pagination actually applied, e.g. for the response meta
     * block.
     */
    pagination: {
        limit: number | undefined,
        offset: number | undefined,
    },

    /**
     * Mount the key-value names and relations the query loads onto the
     * records `findMany(args)` returned, in place. A no-op without
     * `keyValueSources`; synchronous unless a key-value relation
     * carries an asynchronous key gate, so `await` it when gates may be
     * async.
     */
    hydrate: PrismaKeyValueHydrate,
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
     * narrow it to the fieldset (#847), matching the `@rapiq/adapter-memory`
     * projection contract.
     */
    whole : boolean,

    /**
     * Served key-value names picked at this level: they narrow the
     * level like picks, but are read from a source relation instead of
     * being selected.
     */
    served : Set<string>,

    /**
     * The arguments of a key-value source relation, emitted verbatim.
     */
    args? : Record<string, any>,

    /**
     * A pick exists somewhere in this subtree, so the level is
     * projected sparsely (`select`) instead of wholly (`include`).
     */
    refined : boolean,
};

/**
 * A key-value source relation to select under a scope.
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
     * The source relation field.
     */
    relation: string,
    /**
     * Its `findMany` arguments (`where`), or `true`.
     */
    args: Record<string, any> | true,
    /**
     * Fields to force into a selection of the relation the query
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
    select?: Record<string, any>,
    include?: Record<string, any>,
};
