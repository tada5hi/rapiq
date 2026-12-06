/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoadAppendedKey, PathKey } from '@rapiq/adapter-kit';
import {
    KeyResolverRegistry,
    collectLoadKeys,
    createKeyRelationHydrator,
    createKeySchemaLookup,
    planKeyRelationLoads,
    removePathKeys,
    stripFieldConditions,
} from '@rapiq/adapter-kit';
import { applyFieldConditions } from '@rapiq/adapter-memory';
import type {
    IQuery,
    IQueryVisitor,
    ISorts,
    KeyResolverMap,
} from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    assertKeyUsage,
    hasFieldConditions,
    isGroupedQuery,
} from '@rapiq/core';
import type { PrismaKeyContext, PrismaKeyResolver } from '../keys';
import { isRelationSelected } from '../keys';
import type { IMetadata } from '../metadata';
import { defineMetadata, resolveDelegateClient, resolveModelName } from '../metadata';
import type { ProviderOptions } from '../provider';
import { resolveClientProvider, resolveProviderOptions } from '../provider';
import { buildSelection, collectOperandKeys, requireBaselineFields } from './fields';
import { mergeArgs } from './merge';
import { collectRelationPaths } from './relations';
import { buildOrderBy } from './sort';
import { WhereRenderer } from './where';
import type {
    Args,
    ExecuteOptions,
    PrismaAdapterClientOptions,
    PrismaAdapterOptions,
    PrismaAdapterOutput,
    SelectionKeys,
} from './types';

/**
 * Resolve the client-bound options shape: the client comes from the
 * delegate's runtime backref (or explicitly), metadata from its
 * runtime datamodel and the provider from its active connector, each
 * overridable.
 */
function resolveClientOptions(options: PrismaAdapterClientOptions) : {
    metadata: IMetadata,
    provider: ProviderOptions,
} {
    const client = options.client ?? resolveDelegateClient(options.model);

    if (!client && !(options.metadata && options.provider)) {
        throw new AdapterError({
            message: 'The client could not be resolved from the model delegate; ' +
                'pass it explicitly.',
            code: ErrorCode.SCHEMA_UNRESOLVABLE,
        });
    }

    return {
        metadata: options.metadata ?? defineMetadata(client as object, options.model),
        provider: resolveProviderOptions(
            options.provider ?? resolveClientProvider(client as object),
        ),
    };
}

/**
 * The delegate to run against: the model itself when one was passed,
 * otherwise the client property named after the model (prisma
 * lowercases exactly the first letter: `RoleDetail` becomes
 * `client.roleDetail`).
 */
function resolveDelegate(options: PrismaAdapterClientOptions, client?: object) : Record<string, any> | undefined {
    if (typeof options.model === 'object' && options.model !== null) {
        const delegate = options.model as Record<string, any>;

        // a delegate that cannot run is not a binding: leaving it
        // unbound keeps the runners' typed error instead of a raw
        // TypeError from inside findMany.
        return typeof delegate.findMany === 'function' ? delegate : undefined;
    }

    if (!client) {
        return undefined;
    }

    const name = resolveModelName(options.model);
    const property = name.charAt(0).toLowerCase() + name.slice(1);
    const delegate = (client as Record<string, any>)[property];

    if (delegate && typeof delegate.findMany === 'function') {
        return delegate;
    }

    return undefined;
}

/**
 * Prisma orders by a to-one relation's scalar (nested `orderBy`), but
 * not by a to-many relation's field directly (only `_count` is
 * available there, which rapiq does not express). A to-many segment
 * anywhere along a dotted sort path, not only its immediate parent,
 * therefore fails typed here instead of being emitted as written and
 * rejected by prisma with a non-rapiq error, matching the refusal
 * `@rapiq/adapter-drizzle` already throws for every relation-path sort.
 * `isToMany` answering `undefined` (unknown, or not a relation) is not
 * a to-many verdict: the path proceeds exactly as before.
 */
function guardSortRelationPaths(sorts: ISorts, metadata: IMetadata) : void {
    for (const sort of sorts.value) {
        const segments = sort.name.split('.');

        for (let i = 1; i < segments.length; i += 1) {
            if (metadata.isToMany(segments.slice(0, i).join('.'))) {
                throw AdapterError.featureUnsupported('sorts:relation');
            }
        }
    }
}

/**
 * Serializes a parsed query into a prisma `findMany` argument object.
 *
 * A pure serializer: `execute` maps a value to a value, holds no
 * per-call state, and one instance is safely shared across requests.
 * Queries compose BEFORE serialization (`mergeQueries`,
 * `query.filters.and(...)` in `@rapiq/core`), which is why there is
 * no accumulation API. Nothing from prisma is imported; bind the
 * generated argument type to keep the call site checked:
 *
 * ```typescript
 * const adapter = new PrismaAdapter<Prisma.UserFindManyArgs>({
 *     provider: 'postgresql',
 *     metadata: defineMetadata(datamodel, 'User'),
 * });
 *
 * const { args, pagination, hydrate } = adapter.execute(query);
 * const users = await prisma.user.findMany(args);
 *
 * // mounts the keys of the key resolvers, a no-op without them
 * await hydrate(users);
 * ```
 *
 * Bound to a model, `findMany()` and `findManyAndCount()` run the
 * serialization, the hydration and the post-fetch pass of the field
 * conditions in one call:
 *
 * ```typescript
 * const adapter = new PrismaAdapter({ model: prisma.user });
 * const [users, total] = await adapter.findManyAndCount(query);
 * ```
 */
export class PrismaAdapter<
    ARGS extends Args = Args,
> implements IQueryVisitor<PrismaAdapterOutput<ARGS>> {
    protected renderer : WhereRenderer;

    protected metadata : IMetadata;

    protected options : PrismaAdapterOptions;

    protected model : Record<string, any> | undefined;

    /**
     * The adapter's own key resolvers, checked when it was constructed.
     */
    protected keyResolverRegistry : KeyResolverRegistry<PrismaKeyContext, PrismaKeyResolver> | undefined;

    /**
     * With key resolvers (`keyResolvers`, or a read's own), the metadata
     * must name the model of a relation path and the fields of a model
     * (`IMetadata.getModel`, `IMetadata.hasField`, both answered by
     * `defineMetadata`): a resolver serves the records of the schema it
     * is registered under wherever a query reaches them. Without either
     * the adapter is refused (`featureUnsupported('key-resolver:metadata')`).
     * A resolver claiming a field of the model of its records is refused
     * when the key is read (`key-resolver:overlap`).
     */
    constructor(options: PrismaAdapterOptions) {
        this.options = options;

        let provider : ProviderOptions;

        if ('model' in options) {
            const resolved = resolveClientOptions(options);

            this.metadata = resolved.metadata;
            provider = resolved.provider;

            this.model = resolveDelegate(
                options,
                options.client ?? resolveDelegateClient(options.model),
            );
        } else {
            this.metadata = options.metadata;
            provider = resolveProviderOptions(options.provider);
        }

        this.renderer = new WhereRenderer(this.metadata, provider);

        const { keyResolvers } = options;
        const registered = !!keyResolvers && Object.values(keyResolvers).some((items) => items.length > 0);

        if (!keyResolvers || !registered) {
            return;
        }

        this.keyResolverRegistry = this.createKeyResolverRegistry(keyResolvers);

        // a resolver checks its declaration against the others of its
        // schema once: two key relation resolvers sharing a relation,
        // say.
        this.keyResolverRegistry.validate();
    }

    /**
     * The registry of `resolvers`, refused without a metadata naming
     * models and their fields.
     *
     * @internal
     */
    protected createKeyResolverRegistry(resolvers: KeyResolverMap<PrismaKeyResolver>) : KeyResolverRegistry<PrismaKeyContext, PrismaKeyResolver> {
        const { metadata } = this;

        if (!metadata.getModel || !metadata.hasField) {
            throw AdapterError.featureUnsupported(
                'key-resolver:metadata',
                'Key resolvers need a metadata answering getModel and hasField.',
            );
        }

        return new KeyResolverRegistry<PrismaKeyContext, PrismaKeyResolver>(resolvers, {
            context: (path) => this.renderer.keyContext(path),
            isRelationPath: (path) => metadata.isRelation(path) === true,
            isStored: (key) => {
                const model = metadata.getModel!(key.path.length > 0 ? key.path : undefined);

                return typeof model !== 'undefined' && metadata.hasField!(model, key.name);
            },
        });
    }

    /**
     * The key resolvers of a read of `query`: the adapter's and the read's
     * `resolvers`, bound to the schema of the query's records, else to the
     * adapter's `schema` and `registry` options; undefined without
     * resolvers.
     *
     * @internal
     */
    protected bindKeyResolverRegistry(
        query: IQuery,
        resolvers?: KeyResolverMap<PrismaKeyResolver>,
    ) : KeyResolverRegistry<PrismaKeyContext, PrismaKeyResolver> | undefined {
        const base = this.keyResolverRegistry ?? (resolvers ? this.createKeyResolverRegistry({}) : undefined);

        if (!base) {
            return undefined;
        }

        const { schema, registry } = this.options;

        return base.forRead({
            ...(resolvers ? { resolvers } : {}),
            schemaOf: createKeySchemaLookup(query, schema ? { schema, ...(registry ? { registry } : {}) } : undefined),
        });
    }

    // -----------------------------------------------------------

    execute(
        query: IQuery,
        options: ExecuteOptions<ARGS> = {},
    ) : PrismaAdapterOutput<ARGS> {
        return this.serialize(query, options).output;
    }

    /**
     * `execute()`, plus for a runner (`operands: true`) the keys the
     * selection holds only as field condition operands, removed after
     * the post-fetch pass.
     *
     * @internal
     */
    protected serialize(
        query: IQuery,
        options: ExecuteOptions<ARGS>,
        operands = false,
    ) : { output: PrismaAdapterOutput<ARGS>, operands: PathKey[] } {
        // prisma's groupBy is a different call with a different result
        // shape; grouped queries are not supported by this adapter.
        // findMany() and count() serialize through here.
        if (isGroupedQuery(query)) {
            throw AdapterError.featureUnsupported('groups');
        }

        const keyResolverRegistry = this.bindKeyResolverRegistry(query, options.keyResolvers);

        if (keyResolverRegistry) {
            assertKeyUsage(query, (name) => keyResolverRegistry.resolve(name));
        }

        const base = options.base as Args | undefined;

        const filters = this.renderer.build(
            query.filters,
            { caseSensitive: options.caseSensitive ?? this.options.caseSensitive },
            keyResolverRegistry,
        );

        const produced : Args = {};

        if (!filters.impossible && filters.where) {
            produced.where = filters.where;
        }

        const relationPaths = collectRelationPaths(query.relations);
        const loads = keyResolverRegistry ?
            planKeyRelationLoads(keyResolverRegistry, query, relationPaths, (path, relation) => isRelationSelected(base, path, relation)) :
            [];
        // the fields selected only for the loads; one the caller's base
        // selects stays.
        const appended : KeyLoadAppendedKey[] = [];

        const keys : SelectionKeys | undefined = keyResolverRegistry ? {
            claimed: (name: string) => {
                const resolved = keyResolverRegistry.resolve(name);

                return resolved.key ? { path: resolved.path, name: resolved.name } : undefined;
            },
            loads: loads.map(({ load, path }) => ({ ...load, path })),
            append: (path, key) => {
                if (!isRelationSelected(base, path, key)) {
                    appended.push({ path, key });
                }
            },
            primaryKey: (path) => this.primaryKeyOf(path),
        } : undefined;

        const selection = buildSelection(query.fields, relationPaths, keys);

        Object.assign(produced, selection);

        guardSortRelationPaths(query.sorts, this.metadata);

        const orderBy = buildOrderBy(query.sorts);

        if (orderBy.length > 0) {
            produced.orderBy = orderBy;
        }

        // a query without pagination leaves caller-owned take/skip
        // untouched. Nullish (not falsy) checks: an explicit 0 is a
        // value, not absence.
        const { limit, offset } = query.pagination;

        if (typeof limit !== 'undefined') {
            produced.take = limit;
        }

        if (typeof offset !== 'undefined') {
            produced.skip = offset;
        }

        const args = base ? mergeArgs(base, produced) : produced;

        if (base) {
            const required = loads
                .filter(({ path }) => path.length === 0)
                .flatMap(({ load }) => collectLoadKeys(load));

            for (const key of requireBaselineFields(args, required)) {
                appended.push({ path: '', key });
            }
        }

        if (filters.impossible) {
            // `{ OR: [] }` is prisma's `1 = 0`, but only at the ROOT;
            // a nested empty group is stripped, so this cannot go
            // through the generic where conjunction. Sibling operator
            // keys are conjoined, so a caller-owned predicate rides
            // along instead of being dropped.
            args.where = base && base.where ?
                { OR: [], AND: [base.where] } :
                { OR: [] };
        }

        let operandKeys : PathKey[] = [];

        if (operands && hasFieldConditions(query.fields)) {
            // the fields the plain selection selects only for the loads
            const plainAppended : KeyLoadAppendedKey[] = [];
            // what the same selection holds without the operands, merged
            // with the same baseline. A level only the operands keep from
            // selecting no field selects its primary key here if the
            // metadata names one, and nothing otherwise, rather than
            // refusing a query the selection serves.
            let plain = buildSelection(
                stripFieldConditions(query.fields),
                relationPaths,
                keys ? {
                    ...keys,
                    append: (path, key) => {
                        if (!isRelationSelected(base, path, key)) {
                            plainAppended.push({ path, key });
                        }
                    },
                    primaryKey: (path) => this.findPrimaryKey(path) || [],
                } : undefined,
            );

            // a root select left empty is dropped (every field); here it
            // is the empty select it stands for.
            if (selection.select && !plain.select && !plain.include) {
                plain = { select: {} };
            }

            // plus a field a load requires that an operand selects
            // already: `hydrate` leaves it for the post-fetch pass.
            operandKeys = [
                ...collectOperandKeys(args, base ? mergeArgs(base, plain) : plain),
                ...plainAppended
                    .filter((item) => appended.every((other) => other.path !== item.path || other.key !== item.key))
                    .map((item) => ({ path: item.path, name: item.key })),
            ];
        }

        return {
            output: {
                args: args as ARGS,
                pagination: { limit, offset },
                hydrate: createKeyRelationHydrator(loads, appended),
            },
            operands: operandKeys,
        };
    }

    visitQuery(expr: IQuery) : PrismaAdapterOutput<ARGS> {
        return this.execute(expr);
    }

    // -----------------------------------------------------------

    /**
     * Serialize and run in one step: `execute` piped into the bound
     * model's `findMany`, the records hydrated with the keys of the key
     * resolvers, then the post-fetch pass of the field conditions
     * (`applyFieldConditions` of `@rapiq/adapter-memory`), which hides
     * the values a field condition or a name suffix condition denies.
     * Only available on a model-bound adapter, the counterpart of the
     * typeorm adapter running on the bound query builder.
     */
    async findMany<T = Record<string, any>>(
        query: IQuery,
        options: ExecuteOptions<ARGS> = {},
    ) : Promise<T[]> {
        const { output, operands } = this.serialize(query, options, true);
        const records = await this.delegate().findMany(output.args);

        return this.complete<T>(query, records, output, operands, options);
    }

    /**
     * {@link findMany} plus {@link count}: the page and the number of
     * records matching the query BEFORE pagination, from one
     * serialization. The two calls are separate statements; run the
     * adapter on a transaction client for a consistent snapshot.
     */
    async findManyAndCount<T = Record<string, any>>(
        query: IQuery,
        options: ExecuteOptions<ARGS> = {},
    ) : Promise<[T[], number]> {
        const { output, operands } = this.serialize(query, options, true);
        const { args } = output;
        const delegate = this.delegate();

        // one after the other: prisma advises against parallel queries
        // inside an interactive transaction, the binding for a
        // consistent snapshot.
        const records = await delegate.findMany(args);
        const total = await delegate.count(args.where ? { where: args.where } : {});

        return [await this.complete<T>(query, records, output, operands, options), total];
    }

    /**
     * Records matching the query's filters (and the baseline `where`),
     * BEFORE pagination: the total a response meta block reports.
     */
    async count(
        query: IQuery,
        options: ExecuteOptions<ARGS> = {},
    ) : Promise<number> {
        const { args } = this.execute(query, options);

        return this.delegate().count(args.where ? { where: args.where } : {});
    }

    /**
     * Mount the keys of the key resolvers, hide what the field conditions
     * deny, then remove the keys selected only as their operands.
     *
     * @internal
     */
    protected async complete<T>(
        query: IQuery,
        records: T[],
        output: PrismaAdapterOutput<ARGS>,
        operands: PathKey[],
        options: ExecuteOptions<ARGS>,
    ) : Promise<T[]> {
        await output.hydrate(records as Record<string, any>[]);

        if (!hasFieldConditions(query.fields)) {
            return records;
        }

        const redacted = applyFieldConditions(query.fields, records, { caseSensitive: options.caseSensitive ?? this.options.caseSensitive });

        removePathKeys(redacted as Record<string, any>[], operands);

        return redacted;
    }

    /**
     * The primary key fields of the model of the relation path `path`
     * (`IMetadata.getPrimaryKey`), selected for a level the fieldset
     * narrows to claimed keys whose loads select no field of it; a
     * metadata naming none refuses such a level
     * (`featureUnsupported('key-load:primary-key')`).
     *
     * @internal
     */
    protected primaryKeyOf(path: string) : string[] {
        const fields = this.findPrimaryKey(path);

        if (!fields) {
            throw AdapterError.featureUnsupported(
                'key-load:primary-key',
                `The fieldset narrows the level "${path}" to keys whose loads select no field of it, ` +
                'and the metadata names no primary key to select: declare it (isId) or let a load require a field.',
            );
        }

        return fields;
    }

    /**
     * The primary key fields of the model of the relation path `path`,
     * if the metadata names them.
     *
     * @internal
     */
    protected findPrimaryKey(path: string) : string[] | undefined {
        const model = this.metadata.getModel ?
            this.metadata.getModel(path.length > 0 ? path : undefined) :
            undefined;
        const fields = model && this.metadata.getPrimaryKey ?
            this.metadata.getPrimaryKey(model) :
            undefined;

        return fields && fields.length > 0 ? fields : undefined;
    }

    protected delegate() : Record<string, any> {
        if (!this.model) {
            throw new AdapterError({
                message: 'The adapter is not bound to a model; ' +
                    'construct it with `{ model }` to run queries.',
                code: ErrorCode.FEATURE_UNSUPPORTED,
            });
        }

        return this.model;
    }
}

// -----------------------------------------------------------

/**
 * One-shot convenience over {@link PrismaAdapter}.
 */
export function buildPrismaArgs<ARGS extends Args = Args>(
    query: IQuery,
    options: PrismaAdapterOptions & ExecuteOptions<ARGS>,
) : PrismaAdapterOutput<ARGS> {
    return new PrismaAdapter<ARGS>(options).execute(query, options);
}
