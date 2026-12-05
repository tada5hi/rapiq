/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { KeyResolverSet, createKeyRelationHydrate, planKeyRelationLoads } from '@rapiq/adapter-kit';
import type { IQuery, IQueryVisitor, ISorts } from '@rapiq/core';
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
import { buildSelection } from './fields';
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
 */
export class PrismaAdapter<
    ARGS extends Args = Args,
> implements IQueryVisitor<PrismaAdapterOutput<ARGS>> {
    protected renderer : WhereRenderer;

    protected metadata : IMetadata;

    protected options : PrismaAdapterOptions;

    protected model : Record<string, any> | undefined;

    /**
     * The key resolvers, shared with the where renderer.
     */
    protected keyResolvers : KeyResolverSet<PrismaKeyContext, PrismaKeyResolver> | undefined;

    /**
     * With `keyResolvers`, the metadata must name the model of a relation
     * path and the fields of a model (`IMetadata.getModel`,
     * `IMetadata.hasField`, both answered by `defineMetadata`): a resolver
     * serves the records of its model wherever a query reaches them.
     * Without either the adapter is refused
     * (`featureUnsupported('key-resolver:metadata')`).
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

        const { metadata } = this;

        if (options.keyResolvers && options.keyResolvers.length > 0) {
            if (!metadata.getModel || !metadata.hasField) {
                throw AdapterError.featureUnsupported(
                    'key-resolver:metadata',
                    'Key resolvers need a metadata answering getModel and hasField.',
                );
            }

            this.keyResolvers = new KeyResolverSet<PrismaKeyContext, PrismaKeyResolver>(options.keyResolvers, {
                context: () => this.renderer.keyContext(),
                isRelationPath: (path) => metadata.isRelation(path) === true,
            });
        }

        this.renderer = new WhereRenderer(metadata, provider, this.keyResolvers);

        // a resolver checks its declaration against the others once: two
        // key relation resolvers of one model sharing a relation, say.
        this.keyResolvers?.validate();
    }

    // -----------------------------------------------------------

    execute(
        query: IQuery,
        options: ExecuteOptions<ARGS> = {},
    ) : PrismaAdapterOutput<ARGS> {
        // prisma's groupBy is a different call with a different result
        // shape; grouped queries are not supported by this adapter.
        // findMany() and count() serialize through here.
        if (isGroupedQuery(query)) {
            throw AdapterError.featureUnsupported('groups');
        }

        const { keyResolvers } = this;

        if (keyResolvers) {
            assertKeyUsage(query, (name) => keyResolvers.resolve(name));
        }

        const base = options.base as Args | undefined;

        const filters = this.renderer.build(
            query.filters,
            { caseSensitive: options.caseSensitive ?? this.options.caseSensitive },
        );

        const produced : Args = {};

        if (!filters.impossible && filters.where) {
            produced.where = filters.where;
        }

        const relationPaths = collectRelationPaths(
            query.relations,
            keyResolvers ? (path) => !!keyResolvers.resolve(path).resolver : undefined,
        );
        const loads = keyResolvers ?
            planKeyRelationLoads(keyResolvers, query, relationPaths, (scope, relation) => isRelationSelected(base, scope, relation)) :
            [];

        Object.assign(
            produced,
            buildSelection(query.fields, relationPaths, keyResolvers ? {
                claimed: (name) => {
                    const resolved = keyResolvers.resolve(name);

                    return resolved.resolver ? resolved.key : undefined;
                },
                loads: loads.map(({ load }) => load),
            } : undefined),
        );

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

        return {
            args: args as ARGS,
            pagination: { limit, offset },
            hydrate: createKeyRelationHydrate(loads),
        };
    }

    visitQuery(expr: IQuery) : PrismaAdapterOutput<ARGS> {
        return this.execute(expr);
    }

    // -----------------------------------------------------------

    /**
     * Serialize and run in one step: `execute` piped into the bound
     * model's `findMany`, the records hydrated with the keys of the key
     * resolvers. Only available on a model-bound adapter, the counterpart
     * of the typeorm adapter applying its state to the bound query
     * builder.
     */
    async findMany<T = Record<string, any>>(
        query: IQuery,
        options: ExecuteOptions<ARGS> = {},
    ) : Promise<T[]> {
        if (hasFieldConditions(query.fields)) {
            // a field condition (see `IField.condition`) and the name
            // suffix condition of a whole-prefix read are enforced
            // post-fetch; returning the delegate's rows raw would ship
            // the hidden values and keys. The runner
            // refuses instead of failing open: serialize with
            // `execute()` and pipe the fetched rows through
            // `@rapiq/adapter-memory`'s `applyFieldConditions`.
            throw new AdapterError({
                message: 'The query carries field conditions, which findMany() cannot ' +
                    'enforce; use execute() and apply the conditions to the fetched ' +
                    'rows (e.g. applyFieldConditions of @rapiq/adapter-memory).',
                code: ErrorCode.FEATURE_UNSUPPORTED,
            });
        }

        const { args, hydrate } = this.execute(query, options);
        const records = await this.delegate().findMany(args);

        await hydrate(records);

        return records;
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
