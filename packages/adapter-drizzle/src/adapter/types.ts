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
import type { DrizzleKeyHydrator, DrizzleKeyResolver } from '../keys';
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

/**
 * The relational query of one table, `db.query.<table>`, the runners
 * read through. Typed structurally: the package imports nothing from
 * drizzle. `findMany` receives the config `execute()` builds, and the
 * count a config of the same `where` selecting one aggregate extra.
 */
export type DrizzleTableQuery = {
    findMany: (config?: any) => PromiseLike<Record<string, any>[]>,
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
     * The relational query of the table to run against
     * (`db.query.users`), the counterpart of the model delegate of
     * `@rapiq/adapter-prisma`; needed by `findMany()` and
     * `findManyAndCount()` only. Without it the adapter serializes, and
     * the runners reject.
     */
    model?: DrizzleTableQuery,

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
     * Key resolvers serving keys that are no columns of the table
     * (`keyRelationResolver()`), by the name of the schema whose records
     * they serve (`defineKeyResolvers()`), on every record of that schema
     * a query reaches: a filter on a claimed key renders as its
     * resolver's fragment, a requested one is loaded with the records and
     * mounted by `complete()`. A claimed key is refused as a sort and as an
     * operand of a field's condition.
     */
    keyResolvers?: KeyResolverMap<DrizzleKeyResolver>,

    /**
     * The schema of the table's records: a name in `registry`, or a schema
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

    /**
     * Key resolvers of this read by the name of the schema whose records
     * they serve, added after the adapter's own (`keyResolvers`).
     */
    keyResolvers?: KeyResolverMap<DrizzleKeyResolver>,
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
     * Mount the keys the query reads through `keyResolvers` onto the
     * records `findMany(config)` returned, in place, and remove the
     * relations of rows only loaded for them. A no-op without key
     * resolvers; synchronous unless a load reads or a resolver mounts
     * asynchronously, so `await` it.
     *
     * @deprecated use `complete(rows)`: it loads the keys and leaves the
     * rows as the client may see them; `hydrate` alone leaves field
     * condition values, internal and operand-only columns on the rows.
     * Removed in v3.
     */
    hydrate: DrizzleKeyHydrator,

    /**
     * Finish the records of a fetch of your own in place, as
     * `DrizzleAdapter.findMany()` and `findManyAndCount()` do after
     * theirs: load and mount the keys of the key resolvers (a record a
     * `hydrate()` of this output mounted already is not loaded again),
     * apply the field conditions of the query with the read's
     * `caseSensitive` (`redactFieldConditions` of `@rapiq/adapter-memory`:
     * a value a condition denies and every internal field are removed),
     * then remove what the read selected for the server alone: the
     * columns and relations only a field condition reads.
     * The records keep their identity and prototype; respond with them
     * once it resolves. A check of your own that reads such a column (a
     * required column the client may not see, say) runs between the
     * fetch and this call; one on a key a resolver serves reads the rows
     * once this call resolved (a field condition cannot read such a key).
     * Hand it the records the ORM maps, never raw rows: the pass removes
     * properties by their field names. Resolves to nothing: the rows
     * passed are the result.
     */
    complete: (records: Record<string, any>[]) => Promise<void>,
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
     * of being selected as columns.
     */
    claimed : Set<string>,

    /**
     * The `with` config of a relation of rows a key resolver loads,
     * emitted verbatim.
     */
    args? : Record<string, any>,

    /**
     * The relation path of this level (`''` for the root).
     */
    path : string,

    /**
     * Columns a key load reads off the records of this level
     * (`KeyRelationLoad.reference` and `requires`): selected when the level is projected
     * sparsely and no pick or operand selects them already, which
     * `SelectionKeys.append` reports.
     */
    required : Set<string>,

    /**
     * Explicitly requested through `relations`: hydrated as a whole
     * record unless direct `<relation>.<field>` picks exist — those
     * narrow it to the fieldset (#847), matching the
     * `@rapiq/adapter-memory` projection contract.
     */
    whole : boolean,

    /**
     * A pick exists somewhere in this subtree, so the level is
     * projected sparsely (`columns`) instead of wholly.
     */
    refined : boolean,
};

/**
 * A key load of a level: `path` the level (`''` = the root), the
 * relation of rows it loads with `args` (`{ where }`, `true` for every
 * row), and the columns of the level it reads: its `reference` and the
 * columns it `requires`. Not part of the package's exports.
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
     * name as, undefined for a column.
     */
    claimed: (name: string) => PathKey | undefined,
    loads: SelectionKeyLoad[],
    /**
     * A column of the level `path` selected only because a load
     * reads it (its reference, a column it requires), or as the primary key of a level the loads leave
     * without a column: `hydrate` drops it after mounting.
     */
    append?: (path: string, key: string) => void,
    /**
     * The primary key columns of the records of the level `path`.
     */
    primaryKey: (path: string) => string[],
};

export type Selection = {
    columns?: Record<string, boolean>,
    with?: Record<string, any>,
};
