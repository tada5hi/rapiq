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
import type { IQuery, IQueryVisitor, KeyResolverMap } from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    assertKeyUsage,
    hasFieldConditions,
    isGroupedQuery,
} from '@rapiq/core';
import type { DrizzleKeyContext, DrizzleKeyResolver } from '../keys';
import { isColumnSelected, isRelationSelected } from '../keys';
import { resolveProviderOptions } from '../provider';
import {
    buildSelection,
    collectOperandKeys,
    extendSelection,
    requireBaselineColumns,
} from './fields';
import { mergeConfig } from './merge';
import { collectRelationPaths } from './relations';
import { buildOrderBy } from './sort';
import { WhereRenderer } from './where';
import type {
    DrizzleAdapterOptions,
    DrizzleAdapterOutput,
    DrizzleTableQuery,
    ExecuteOptions,
    FindManyConfig,
    SelectionKeys,
} from './types';

/**
 * The output key of the count's aggregate extra.
 */
const COUNT_KEY = 'count';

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
 *
 * Bound to a table query (`model: db.query.users`), `findMany()` and
 * `findManyAndCount()` run the serialization, the hydration and the
 * post-fetch pass of the field conditions in one call.
 */
export class DrizzleAdapter<
    CONFIG extends FindManyConfig = FindManyConfig,
> implements IQueryVisitor<DrizzleAdapterOutput<CONFIG>> {
    protected renderer : WhereRenderer;

    protected options : DrizzleAdapterOptions;

    /**
     * The adapter's own key resolvers, checked when it was constructed.
     */
    protected keyResolverRegistry : KeyResolverRegistry<DrizzleKeyContext, DrizzleKeyResolver> | undefined;

    /**
     * With key resolvers (`keyResolvers`, or a read's own), the metadata
     * must name the table of a relation path and the columns and
     * relations of a table (`IMetadata.getTable`, `IMetadata.hasField`,
     * both answered by `defineMetadata`): a resolver serves the records of
     * the schema it is registered under wherever a query reaches them.
     * Without either the adapter is refused
     * (`featureUnsupported('key-resolver:metadata')`). A resolver claiming
     * a column or relation of the table of its records is refused when
     * the key is read (`key-resolver:overlap`).
     */
    constructor(options: DrizzleAdapterOptions) {
        this.options = options;

        this.renderer = new WhereRenderer(options.metadata, resolveProviderOptions(options.provider));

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
     * tables and their fields.
     *
     * @internal
     */
    protected createKeyResolverRegistry(resolvers: KeyResolverMap<DrizzleKeyResolver>) : KeyResolverRegistry<DrizzleKeyContext, DrizzleKeyResolver> {
        const { metadata } = this.options;

        if (!metadata.getTable || !metadata.hasField) {
            throw AdapterError.featureUnsupported(
                'key-resolver:metadata',
                'Key resolvers need a metadata answering getTable and hasField.',
            );
        }

        return new KeyResolverRegistry<DrizzleKeyContext, DrizzleKeyResolver>(resolvers, {
            context: (path) => this.renderer.keyContext(path),
            isRelationPath: (path) => metadata.isRelation(path) === true,
            isStored: (key) => {
                const table = metadata.getTable!(key.path.length > 0 ? key.path : undefined);

                return typeof table !== 'undefined' && metadata.hasField!(table, key.name);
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
        resolvers?: KeyResolverMap<DrizzleKeyResolver>,
    ) : KeyResolverRegistry<DrizzleKeyContext, DrizzleKeyResolver> | undefined {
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
        options: ExecuteOptions<CONFIG> = {},
    ) : DrizzleAdapterOutput<CONFIG> {
        return this.serialize(query, options).output;
    }

    /**
     * `execute()` plus whether the filters can match no record, which
     * the count needs (the config expresses that as `limit: 0`, which a
     * query's own `limit: 0` reads alike), and for a runner
     * (`operands: true`) the keys the selection holds only as field
     * condition operands, removed after the post-fetch pass.
     *
     * @internal
     */
    protected serialize(
        query: IQuery,
        options: ExecuteOptions<CONFIG>,
        operands = false,
    ) : {
        output: DrizzleAdapterOutput<CONFIG>, 
        impossible: boolean, 
        operands: PathKey[] 
    } {
        // the relational-queries findMany config has no grouping;
        // grouped queries are not supported by this adapter.
        if (isGroupedQuery(query)) {
            throw AdapterError.featureUnsupported('groups');
        }

        const keyResolverRegistry = this.bindKeyResolverRegistry(query, options.keyResolvers);

        if (keyResolverRegistry) {
            assertKeyUsage(query, (name) => keyResolverRegistry.resolve(name));
        }

        const base = options.base as FindManyConfig | undefined;

        const filters = this.renderer.build(
            query.filters,
            { caseSensitive: options.caseSensitive ?? this.options.caseSensitive },
            keyResolverRegistry,
        );

        const produced : FindManyConfig = {};

        if (!filters.impossible && filters.where) {
            produced.where = filters.where;
        }

        const relationPaths = collectRelationPaths(query.relations);
        const loads = keyResolverRegistry ?
            planKeyRelationLoads(keyResolverRegistry, query, relationPaths, (path, relation) => isRelationSelected(base, path, relation)) :
            [];
        // the columns selected only for the loads; one the caller's base
        // selects stays.
        const appended : KeyLoadAppendedKey[] = [];

        const keys : SelectionKeys | undefined = keyResolverRegistry ? {
            claimed: (name: string) => {
                const resolved = keyResolverRegistry.resolve(name);

                return resolved.key ? { path: resolved.path, name: resolved.name } : undefined;
            },
            loads: loads.map(({ load, path }) => ({ ...load, path })),
            append: (path, key) => {
                if (!isColumnSelected(base, path, key)) {
                    appended.push({ path, key });
                }
            },
            primaryKey: (path) => this.primaryKeyOf(path),
        } : undefined;

        const selection = buildSelection(query.fields, relationPaths, this.options.metadata, keys);
        // the columns the plain selection selects only for the loads
        const plainAppended : KeyLoadAppendedKey[] = [];
        // the same selection without the force-projected condition
        // operands (rapiq#830), for a baseline or a runner. A level only
        // the operands keep from selecting no column selects its primary
        // key here if the metadata names one, and nothing otherwise,
        // rather than refusing a query the selection serves.
        const plain = (base || operands) && hasFieldConditions(query.fields) ?
            buildSelection(
                stripFieldConditions(query.fields),
                relationPaths,
                this.options.metadata,
                keys ? {
                    ...keys,
                    append: (path, key) => {
                        if (!isColumnSelected(base, path, key)) {
                            plainAppended.push({ path, key });
                        }
                    },
                    primaryKey: (path) => this.findPrimaryKey(path) || [],
                } : undefined,
            ) :
            undefined;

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

        let config : FindManyConfig;

        if (!base) {
            config = { ...produced, ...selection };
        } else if (plain) {
            // the fieldset's selection follows the merge rules, while the
            // operands only ever extend what the merge selects: an operand
            // on a relation must not replace the baseline's entry of it
            // (rapiq#1069).
            config = extendSelection(mergeConfig(base, { ...produced, ...plain }), selection) as FindManyConfig;
        } else {
            config = mergeConfig(base, { ...produced, ...selection });
        }

        if (base) {
            const required = loads
                .filter(({ path }) => path.length === 0)
                .flatMap(({ load }) => collectLoadKeys(load));

            for (const key of requireBaselineColumns(config, required)) {
                appended.push({ path: '', key });
            }
        }

        if (filters.impossible) {
            // the filter object has no dialect-free `1 = 0` literal
            // (an empty group is stripped, not falsified), so an
            // impossible root is expressed through the config instead:
            // `limit: 0` returns no rows on every dialect, and a
            // caller-owned baseline cannot widen an unsatisfiable
            // condition.
            config.limit = 0;
        }

        let operandKeys : PathKey[] = [];

        if (operands && plain) {
            // what the selection holds without the operands, merged with
            // the same baseline, and a column a load requires that an
            // operand selects already: `hydrate` leaves it for the
            // post-fetch pass.
            operandKeys = [
                ...collectOperandKeys(config, base ? mergeConfig(base, plain) : plain),
                ...plainAppended
                    .filter((item) => appended.every((other) => other.path !== item.path || other.key !== item.key))
                    .map((item) => ({ path: item.path, name: item.key })),
            ];
        }

        return {
            output: {
                config: config as CONFIG,
                pagination: { limit, offset },
                hydrate: createKeyRelationHydrator(loads, appended),
            },
            impossible: filters.impossible,
            operands: operandKeys,
        };
    }

    visitQuery(expr: IQuery) : DrizzleAdapterOutput<CONFIG> {
        return this.execute(expr);
    }

    // -----------------------------------------------------------

    /**
     * Serialize and run in one step: `execute` piped into the bound
     * table query's `findMany`, the records hydrated with the keys of the
     * key resolvers, then the post-fetch pass of the field conditions
     * (`applyFieldConditions` of `@rapiq/adapter-memory`), which hides
     * the values a field condition or a name suffix condition denies.
     * Only available on an adapter constructed with `model`.
     */
    async findMany<T = Record<string, any>>(
        query: IQuery,
        options: ExecuteOptions<CONFIG> = {},
    ) : Promise<T[]> {
        const { output, operands } = this.serialize(query, options, true);
        const records = await this.tableQuery().findMany(output.config);

        return this.complete<T>(query, records, output, operands, options);
    }

    /**
     * {@link findMany} plus the number of records matching the query's
     * filters (and the baseline `where`) BEFORE pagination: the total a
     * response meta block reports. The relational queries have no count,
     * so it is a second `findMany` of the same `where` that selects no
     * column and one aggregate extra, `count(*)`, through the `sql` tag
     * drizzle hands to an extra; a single row comes back, whatever the
     * number of matches. The two calls are separate statements; bind the
     * adapter to a transaction's `tx.query.<table>` for a consistent
     * snapshot.
     */
    async findManyAndCount<T = Record<string, any>>(
        query: IQuery,
        options: ExecuteOptions<CONFIG> = {},
    ) : Promise<[T[], number]> {
        const {
            output, 
            impossible, 
            operands, 
        } = this.serialize(query, options, true);
        const table = this.tableQuery();

        const records = await table.findMany(output.config);

        let total = 0;

        if (!impossible) {
            const [row] = await table.findMany({
                ...(output.config.where ? { where: output.config.where } : {}),
                columns: {},
                extras: { [COUNT_KEY]: (_table: unknown, { sql }: { sql: (...input: any[]) => unknown }) => sql`count(*)` },
            });

            // pg answers a bigint count as a string
            total = Number(row?.[COUNT_KEY] ?? 0);
        }

        return [await this.complete<T>(query, records, output, operands, options), total];
    }

    /**
     * Mount the keys of the key resolvers, hide what the field conditions
     * deny, then remove the keys selected only as their operands.
     *
     * @internal
     */
    protected async complete<T>(
        query: IQuery,
        records: Record<string, any>[],
        output: DrizzleAdapterOutput<CONFIG>,
        operands: PathKey[],
        options: ExecuteOptions<CONFIG>,
    ) : Promise<T[]> {
        await output.hydrate(records);

        if (!hasFieldConditions(query.fields)) {
            return records as T[];
        }

        const redacted = applyFieldConditions(query.fields, records, { caseSensitive: options.caseSensitive ?? this.options.caseSensitive });

        removePathKeys(redacted, operands);

        return redacted as T[];
    }

    /**
     * @internal
     */
    protected tableQuery() : DrizzleTableQuery {
        if (!this.options.model) {
            throw new AdapterError({
                message: 'The adapter is not bound to a table query; ' +
                    'construct it with `{ model: db.query.<table> }` to run queries.',
                code: ErrorCode.FEATURE_UNSUPPORTED,
            });
        }

        return this.options.model;
    }

    /**
     * The primary key columns of the table of the relation path `path`
     * (`IMetadata.getPrimaryKey`), selected for a level the fieldset
     * narrows to claimed keys whose loads select nothing of it; a
     * metadata naming none refuses such a level
     * (`featureUnsupported('key-load:primary-key')`).
     *
     * @internal
     */
    protected primaryKeyOf(path: string) : string[] {
        const columns = this.findPrimaryKey(path);

        if (!columns) {
            throw AdapterError.featureUnsupported(
                'key-load:primary-key',
                `The fieldset narrows the level "${path}" to keys whose loads select nothing of it, ` +
                'and the metadata names no primary key to select: declare it (primary) or let a load require a column.',
            );
        }

        return columns;
    }

    /**
     * The primary key columns of the table of the relation path `path`,
     * if the metadata names them.
     *
     * @internal
     */
    protected findPrimaryKey(path: string) : string[] | undefined {
        const { metadata } = this.options;
        const table = metadata.getTable ?
            metadata.getTable(path.length > 0 ? path : undefined) :
            undefined;
        const columns = table && metadata.getPrimaryKey ?
            metadata.getPrimaryKey(table) :
            undefined;

        return columns && columns.length > 0 ? columns : undefined;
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
