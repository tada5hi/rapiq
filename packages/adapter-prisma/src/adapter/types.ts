/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    KeyResolverMap,
    PathKey,
    Schema,
    SchemaRegistry,
} from '@rapiq/core';
import type { PrismaKeyHydrator, PrismaKeyResolver } from '../keys';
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
     * Key resolvers serving keys that are no fields of the model
     * (`keyRelationResolver()`), by the name of the schema whose records
     * they serve (`defineKeyResolvers()`), on every record of that schema
     * a query reaches: a filter on a claimed key renders as its
     * resolver's fragment, a requested one is loaded with the records and
     * mounted by `complete()`. A claimed key is refused as a sort and as an
     * operand of a field's condition.
     */
    keyResolvers?: KeyResolverMap<PrismaKeyResolver>,

    /**
     * The schema of the model's records: a name in `registry`, or a schema
     * object (registered or not). Key resolvers read the schema of the
     * records at each relation path from it (`SchemaRegistry.resolve()`):
     * the schema declares its own resolvers, and its name selects those of
     * `keyResolvers`. A read with key resolvers but no `schema` is refused
     * as a whole (`featureUnsupported('key-resolver:schema')`).
     */
    schema?: Schema<any> | string,

    /**
     * The registry the schemas of its related records resolve
     * through; without it only the root has a schema.
     */
    registry?: SchemaRegistry,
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
     * Key resolvers serving keys that are no fields of the model
     * (`keyRelationResolver()`), by the name of the schema whose records
     * they serve (`defineKeyResolvers()`), on every record of that schema
     * a query reaches: a filter on a claimed key renders as its
     * resolver's fragment, a requested one is loaded with the records and
     * mounted by `complete()`. A claimed key is refused as a sort and as an
     * operand of a field's condition.
     */
    keyResolvers?: KeyResolverMap<PrismaKeyResolver>,

    /**
     * The schema of the model's records: a name in `registry`, or a schema
     * object (registered or not). Key resolvers read the schema of the
     * records at each relation path from it (`SchemaRegistry.resolve()`):
     * the schema declares its own resolvers, and its name selects those of
     * `keyResolvers`. A read with key resolvers but no `schema` is refused
     * as a whole (`featureUnsupported('key-resolver:schema')`).
     */
    schema?: Schema<any> | string,

    /**
     * The registry the schemas of its related records resolve
     * through; without it only the root has a schema.
     */
    registry?: SchemaRegistry,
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

    /**
     * Key resolvers of this read by the name of the schema whose records
     * they serve, added after the adapter's own (`keyResolvers`).
     */
    keyResolvers?: KeyResolverMap<PrismaKeyResolver>,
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
     * Mount the keys the query reads through `keyResolvers` onto the
     * records `findMany(args)` returned, in place, and remove the
     * relations of rows only loaded for them. A no-op without key
     * resolvers; synchronous unless a load reads or a resolver mounts
     * asynchronously, so `await` it.
     *
     * @deprecated use `complete(rows)`: it loads the keys and leaves the
     * rows as the client may see them; `hydrate` alone leaves field
     * condition values, internal and operand-only columns on the rows.
     * Removed in v3.
     */
    hydrate: PrismaKeyHydrator,

    /**
     * Finish the rows of a fetch of your own in place, as
     * `PrismaAdapter.findMany()` and `findManyAndCount()` do after
     * theirs: load and mount the keys of the key resolvers (a record a
     * `hydrate()` of this output mounted already is not loaded again),
     * apply the field conditions of the query with the read's
     * `caseSensitive` (`redactFieldConditions` of `@rapiq/adapter-memory`:
     * a value a condition denies and every internal field are removed),
     * then remove what the read selected for the server alone: the
     * columns and relations only a field condition reads.
     * The rows keep their identity and prototype; respond with them
     * once it resolves. A check of your own that reads such a column (a
     * required column the client may not see, say) runs between the
     * fetch and this call; one on a key a resolver serves reads the rows
     * once this call resolved (a field condition cannot read such a key).
     * Hand it the records the ORM maps, never raw rows: the pass removes
     * properties by their field names. Resolves to nothing: the rows
     * passed are the result.
     */
    complete: (rows: Record<string, any>[]) => Promise<void>,
};



export type SelectionNode = {
    /**
     * Scalar field names picked at this level.
     */
    picks : Set<string>,

    children : Map<string, SelectionNode>,

    /**
     * Condition-operand columns (`Field.condition` reads, rapiq#830) forced
     * into the selection at this level. Selected like picks, but never
     * counted for the include-narrowing veto (#847): behind a whole
     * relation the hydration covers them anyway.
     */
    operands : Set<string>,

    /**
     * Keys a resolver claims picked at this level: they narrow the
     * level like picks, but are mounted from a relation of rows instead
     * of being selected.
     */
    claimed : Set<string>,

    /**
     * The arguments of a relation of rows a key resolver loads, emitted
     * verbatim.
     */
    args? : Record<string, any>,

    /**
     * The relation path of this level (`''` for the root).
     */
    path : string,

    /**
     * Fields a key load reads off the records of this level
     * (`KeyRelationLoad.reference` and `requires`): selected when the level is projected
     * sparsely and no pick or operand selects them already, which
     * `SelectionKeys.append` reports.
     */
    required : Set<string>,

    /**
     * Explicitly requested through `relations`: hydrated as a whole
     * record unless direct `<relation>.<field>` picks exist — those
     * narrow it to the fieldset (#847), matching the `@rapiq/adapter-memory`
     * projection contract.
     */
    whole : boolean,

    /**
     * A pick exists somewhere in this subtree, so the level is
     * projected sparsely (`select`) instead of wholly (`include`).
     */
    refined : boolean,
};

/**
 * A key load of a level: `path` the level (`''` = the root), the
 * relation of rows it selects with `args` (`{ where }`, `true` for every
 * row), and the fields of the level it reads: its `reference` and the
 * fields it `requires`. Not part of the package's exports.
 */
export type SelectionKeyLoad = {
    path: string,
    relation?: string,
    args?: Record<string, any> | true,
    reference?: string | string[],
    requires?: string[],
};

/**
 * The keys resolvers claim in a selection (see `buildSelection`). Not
 * part of the package's exports.
 */
export type SelectionKeys = {
    /**
     * The level and the key relative to it a resolver claims a field
     * name as, undefined for a field.
     */
    claimed: (name: string) => PathKey | undefined,
    loads: SelectionKeyLoad[],
    /**
     * A field of the level `path` selected only because a load
     * reads it (its reference, a field it requires), or as the primary key of a level the loads leave
     * without a field: `hydrate` drops it after mounting.
     */
    append?: (path: string, key: string) => void,
    /**
     * The primary key fields of the records of the level `path`.
     */
    primaryKey: (path: string) => string[],
};

export type Selection = {
    select?: Record<string, any>,
    include?: Record<string, any>,
};
