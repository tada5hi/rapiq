/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { KeyResolverSet, createKeyRelationHydrate, planKeyRelationLoads } from '@rapiq/adapter-kit';
import type { IQuery, IQueryVisitor } from '@rapiq/core';
import { AdapterError, assertKeyUsage, isGroupedQuery } from '@rapiq/core';
import type { DrizzleKeyContext, DrizzleKeyResolver } from '../keys';
import { isRelationSelected } from '../keys';
import { resolveProviderOptions } from '../provider';
import { buildSelection } from './fields';
import { mergeConfig } from './merge';
import { collectRelationPaths } from './relations';
import { buildOrderBy } from './sort';
import { WhereRenderer } from './where';
import type {
    DrizzleAdapterOptions,
    DrizzleAdapterOutput,
    ExecuteOptions,
    FindManyConfig,
} from './types';

/**
 * Serializes a parsed query into a drizzle relational-queries v2
 * `findMany` config object.
 *
 * A pure serializer: `execute` maps a value to a value, holds no
 * per-call state, and one instance is safely shared across requests.
 * Queries compose BEFORE serialization (`mergeQueries`,
 * `query.filters.and(...)` in `@rapiq/core`), which is why there is
 * no accumulation API. Nothing from drizzle is imported; bind the
 * concrete config type to keep the call site checked:
 *
 * ```typescript
 * const adapter = new DrizzleAdapter({
 *     provider: 'pg',
 *     metadata: defineMetadata(datamodel, 'users'),
 * });
 *
 * const { config, pagination, hydrate } = adapter.execute(query);
 * const users = await db.query.users.findMany(config);
 *
 * // mounts the keys of the key resolvers, a no-op without them
 * await hydrate(users);
 * ```
 */
export class DrizzleAdapter<
    CONFIG extends FindManyConfig = FindManyConfig,
> implements IQueryVisitor<DrizzleAdapterOutput<CONFIG>> {
    protected renderer : WhereRenderer;

    protected options : DrizzleAdapterOptions;

    /**
     * The key resolvers, shared with the where renderer.
     */
    protected keyResolvers : KeyResolverSet<DrizzleKeyContext, DrizzleKeyResolver> | undefined;

    /**
     * With `keyResolvers`, the metadata must name the table of a relation
     * path and the columns and relations of a table (`IMetadata.getTable`,
     * `IMetadata.hasField`, both answered by `defineMetadata`): a resolver
     * serves the records of its table wherever a query reaches them.
     * Without either the adapter is refused
     * (`featureUnsupported('key-resolver:metadata')`).
     */
    constructor(options: DrizzleAdapterOptions) {
        this.options = options;

        const { metadata } = options;

        if (options.keyResolvers && options.keyResolvers.length > 0) {
            if (!metadata.getTable || !metadata.hasField) {
                throw AdapterError.featureUnsupported(
                    'key-resolver:metadata',
                    'Key resolvers need a metadata answering getTable and hasField.',
                );
            }

            this.keyResolvers = new KeyResolverSet<DrizzleKeyContext, DrizzleKeyResolver>(options.keyResolvers, {
                context: () => this.renderer.keyContext(),
                isRelationPath: (path) => metadata.isRelation(path) === true,
            });
        }

        this.renderer = new WhereRenderer(
            metadata,
            resolveProviderOptions(options.provider),
            this.keyResolvers,
        );

        // a resolver checks its declaration against the others once: two
        // key relation resolvers of one table sharing a relation, say.
        this.keyResolvers?.validate();
    }

    // -----------------------------------------------------------

    execute(
        query: IQuery,
        options: ExecuteOptions<CONFIG> = {},
    ) : DrizzleAdapterOutput<CONFIG> {
        // the relational-queries findMany config has no grouping;
        // grouped queries are not supported by this adapter.
        if (isGroupedQuery(query)) {
            throw AdapterError.featureUnsupported('groups');
        }

        const { keyResolvers } = this;

        if (keyResolvers) {
            assertKeyUsage(query, (name) => keyResolvers.resolve(name));
        }

        const base = options.base as FindManyConfig | undefined;

        const filters = this.renderer.build(
            query.filters,
            { caseSensitive: options.caseSensitive ?? this.options.caseSensitive },
        );

        const produced : FindManyConfig = {};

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
            buildSelection(
                query.fields,
                relationPaths,
                this.options.metadata,
                keyResolvers ? {
                    claimed: (name) => {
                        const resolved = keyResolvers.resolve(name);

                        return resolved.resolver ? resolved.key : undefined;
                    },
                    loads: loads.map(({ load }) => load),
                } : undefined,
            ),
        );

        const orderBy = buildOrderBy(query.sorts);

        if (Object.keys(orderBy).length > 0) {
            produced.orderBy = orderBy;
        }

        // a query without pagination leaves caller-owned limit/offset
        // untouched. Nullish (not falsy) checks: an explicit 0 is a
        // value, not absence.
        const { limit, offset } = query.pagination;

        if (typeof limit !== 'undefined') {
            produced.limit = limit;
        }

        if (typeof offset !== 'undefined') {
            produced.offset = offset;
        }

        const config = base ? mergeConfig(base, produced) : produced;

        if (filters.impossible) {
            // the filter object has no dialect-free `1 = 0` literal
            // (an empty group is stripped, not falsified), so an
            // impossible root is expressed through the config instead:
            // `limit: 0` returns no rows on every dialect, and a
            // caller-owned baseline cannot widen an unsatisfiable
            // condition.
            config.limit = 0;
        }

        return {
            config: config as CONFIG,
            pagination: { limit, offset },
            hydrate: createKeyRelationHydrate(loads),
        };
    }

    visitQuery(expr: IQuery) : DrizzleAdapterOutput<CONFIG> {
        return this.execute(expr);
    }
}

// -----------------------------------------------------------

/**
 * One-shot convenience over {@link DrizzleAdapter}.
 */
export function buildDrizzleConfig<CONFIG extends FindManyConfig = FindManyConfig>(
    query: IQuery,
    options: DrizzleAdapterOptions & ExecuteOptions<CONFIG>,
) : DrizzleAdapterOutput<CONFIG> {
    return new DrizzleAdapter<CONFIG>(options).execute(query, options);
}
