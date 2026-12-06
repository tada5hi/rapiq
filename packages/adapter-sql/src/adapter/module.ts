import type {
    AdapterOptions,
    ExecuteOptions,
    GroupedSqlFragments,
    IRootAdapter,
    SqlFragments,
} from './types';
/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { KeyLoadSet, KeyResolverRegistry } from '@rapiq/adapter-kit';
import type {
    IQuery,
    MaybeAsync,
    ObjectLiteral,
} from '@rapiq/core';
import { AdapterError, assertKeyUsage, isGroupedQuery } from '@rapiq/core';
import { QueryVisitor } from '../visitor';


import { FieldsAdapter } from './fields';
import { FiltersAdapter } from './filters';
import { buildGroupedClauses } from './grouped';
import type {
    SqlKeyContext,
    SqlKeyLoad,
    SqlKeyResolver,
    SqlLoadStatement,
} from './keys';
import { PaginationAdapter } from './pagination';
import { RelationsAdapter } from './relations';
import { SortsAdapter } from './sort';

export class Adapter implements IRootAdapter<SqlFragments> {
    public readonly relations : RelationsAdapter;

    public readonly fields : FieldsAdapter;

    public readonly filters : FiltersAdapter;

    public readonly pagination : PaginationAdapter;

    public sorts : SortsAdapter;

    protected readonly options : AdapterOptions;

    /**
     * The adapter's own key resolvers, checked when it was constructed;
     * every read binds them (and its own) to the schema of its records
     * and shares the result with the sub-adapters.
     */
    protected readonly keyResolverRegistry : KeyResolverRegistry<SqlKeyContext, SqlKeyResolver>;

    /**
     * The last read, bound to the schema of its records with or without
     * key resolvers: the read a `clear: false` read continues.
     *
     * @internal
     */
    protected readKeyResolverRegistry : KeyResolverRegistry<SqlKeyContext, SqlKeyResolver> | undefined;

    // -----------------------------------------------------------

    constructor(options: AdapterOptions) {
        this.options = options;

        this.relations = new RelationsAdapter({
            join: () => true,
            relationAlias: options.relationAlias,
        });
        this.fields = new FieldsAdapter(this.relations, {
            escapeField: options.escapeField,
            rootAlias: options.rootAlias,
        });

        // forward the full DialectOptions rather than hand-picking known
        // members: FiltersContainerOptions is `{ rootAlias? } & DialectOptions`,
        // so a hand-picked subset silently drops any option added later
        // (this is how `mod` went missing here while `FiltersAdapter`
        // itself supported it all along).
        this.filters = new FiltersAdapter(this.relations, options);

        this.pagination = new PaginationAdapter();

        this.sorts = new SortsAdapter(this.relations, {
            escapeField: options.escapeField,
            rootAlias: options.rootAlias,
        });

        this.keyResolverRegistry = new KeyResolverRegistry<SqlKeyContext, SqlKeyResolver>(options.keyResolvers ?? {}, {
            context: (path) => this.filters.keyContext(path),
            isRelationPath: (path) => this.relations.isRelationPath(path),
        });

        // a resolver checks its declaration against the others of its
        // schema once: two key table resolvers serving one name, say.
        this.keyResolverRegistry.validate();
    }

    /**
     * Bind the key resolvers to the read of `query`
     * (`KeyResolverRegistry.bindRead`): the adapter's and the read's
     * `keyResolvers`, the schema of the query's records, else the
     * adapter's `schema` and `registry` options. A read with `clear:
     * false` continues the previous one, with its key resolvers and its
     * schema, never the adapter's options, and is refused when parsed
     * against another root schema (`key-resolver:continuation`). The
     * sub-adapters read keys through the answer, undefined without
     * resolvers; nothing of a read survives the next one.
     *
     * @internal
     */
    protected bindKeyResolverRegistry(
        query: IQuery,
        options: ExecuteOptions,
    ) : KeyResolverRegistry<SqlKeyContext, SqlKeyResolver> | undefined {
        const base = (options.clear === false ? this.readKeyResolverRegistry : undefined) ?? this.keyResolverRegistry;
        const read = base.bindRead({
            query,
            resolvers: options.keyResolvers,
            schema: this.options.schema,
            registry: this.options.registry,
        });
        const bound = read.isEmpty() ? undefined : read;

        this.readKeyResolverRegistry = read;
        this.relations.setKeyResolverRegistry(bound);
        this.fields.setKeyResolverRegistry(bound);
        this.filters.setKeyResolverRegistry(bound);
        this.sorts.setKeyResolverRegistry(bound);

        return bound;
    }

    // -----------------------------------------------------------

    /**
     * @deprecated use {@link Adapter.sorts}. Removed in 3.0.
     */
    get sort() : SortsAdapter {
        return this.sorts;
    }

    /**
     * @deprecated use {@link Adapter.sorts}. Removed in 3.0.
     */
    set sort(value: SortsAdapter) {
        this.sorts = value;
    }

    // -----------------------------------------------------------

    clear() {
        this.fields.clear();
        this.filters.clear();
        this.pagination.clear();
        this.sorts.clear();
        this.relations.clear();
    }

    // -----------------------------------------------------------

    /**
     * Walk `query` into the sub-adapters and collect the accumulated
     * clause fragments. Plain SQL has no backend target — it returns the
     * fragments for the caller to assemble.
     */
    execute(query: IQuery, options: ExecuteOptions = {}) : SqlFragments {
        // a grouped query returns aggregated rows, never records; the
        // record fragments would silently drop the grain.
        if (isGroupedQuery(query)) {
            throw AdapterError.featureUnsupported('groups');
        }

        const keyResolverRegistry = this.bindKeyResolverRegistry(query, options);

        if (keyResolverRegistry) {
            assertKeyUsage(query, (name) => keyResolverRegistry.resolve(name));
        }

        if (options.clear ?? true) {
            this.clear();
        }

        query.accept(new QueryVisitor(this, { caseSensitive: options.caseSensitive }));

        const [where, params] = this.filters.getQueryAndParameters();
        const columns = this.fields.getColumns();

        // before the relations are read: a reference appended for a
        // relation's load registers that relation's join.
        const loads = keyResolverRegistry ? this.buildLoadStatements(columns) : undefined;

        return {
            columns,
            where,
            params,
            orderBy: this.sorts.getOrderBy(),
            limit: this.pagination.limit,
            offset: this.pagination.offset,
            relations: this.relations.getPaths(),
            ...(loads ? { loads } : {}),
        };
    }

    /**
     * The follow-up loads the key resolvers need for the selection
     * `columns` (see `FieldsBaseAdapter.planKeyLoads`), which may gain
     * the references the loads correlate on.
     */
    protected buildLoadStatements(columns: string[]) : SqlLoadStatement[] {
        const set = new KeyLoadSet(this.fields.planKeyLoads<SqlKeyLoad, SqlKeyResolver>(columns));

        return set.items.map((item) : SqlLoadStatement => {
            const { load } = item;
            const statement = {
                path: item.path,
                ...(load.names ? { names: load.names } : {}),
                referenceIds: (records: ObjectLiteral[]) => set.referenceIds(records, item),
                merge: (records: ObjectLiteral[], rows: MaybeAsync<ObjectLiteral[]>) => set.merge(records, item, rows),
            };

            if (load.fetch) {
                const { fetch } = load;

                return {
                    ...statement,
                    fetch: (referenceIds) => {
                        // no references, nothing to read.
                        if (referenceIds.length === 0) {
                            return [];
                        }

                        // a read throwing reaches merge as a rejection,
                        // which drops the appended keys.
                        try {
                            return fetch.call(load, referenceIds);
                        } catch (error) {
                            return Promise.reject(error);
                        }
                    },
                };
            }

            if (load.build) {
                const { build } = load;

                return { ...statement, build: (referenceIds) => build.call(load, referenceIds) };
            }

            // a load reading no rows: a key computed from the record.
            return { ...statement, fetch: () => [] };
        });
    }

    /**
     * Walk a grouped query (groups and/or aggregates) into clause
     * fragments. Relations are joined only as far as a filter traverses
     * them and are never hydrated: a hydration join of a to-many
     * relation would multiply every aggregate. A filter across a to-many
     * relation still joins it; the caller owns the join and may render
     * it as a semi-join instead.
     */
    executeGrouped(query: IQuery, options: ExecuteOptions = {}) : GroupedSqlFragments {
        this.bindKeyResolverRegistry(query, options);

        if (options.clear ?? true) {
            this.clear();
        }

        const clauses = buildGroupedClauses(query, this.filters, this.options.bucket);

        const visitor = new QueryVisitor(this, { caseSensitive: options.caseSensitive });

        query.filters.accept(visitor.filters);
        query.pagination.accept(visitor.pagination);

        const [where, params] = this.filters.getQueryAndParameters();
        const { escapeField } = this.options;

        return {
            columns: clauses.selects.map((select) => `${select.expression} as ${escapeField(select.key)}`),
            where,
            params,
            groupBy: clauses.groupBy,
            orderBy: clauses.orderBy.map((item) => `${escapeField(item.key)} ${item.direction}`),
            limit: this.pagination.limit,
            offset: this.pagination.offset,
            relations: this.relations.getPaths(),
        };
    }
}
