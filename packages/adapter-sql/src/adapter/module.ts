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
import {
    AdapterError,
    assertKeyUsage,
    isGroupedQuery,
    toIssuePath,
} from '@rapiq/core';
import { QueryVisitor } from '../visitor';


import type { FieldsContainerOptions } from './fields';
import { FieldsAdapter } from './fields';
import type { FiltersContainerOptions } from './filters';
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
import type { SortsContainerOptions } from './sort';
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
            isRelationName: (path) => this.isSchemaRelation(path),
        });
        this.fields = this.createFieldsAdapter(this.relations, {
            escapeField: options.escapeField,
            rootAlias: options.rootAlias,
        });

        // forward the full DialectOptions rather than hand-picking known
        // members: FiltersContainerOptions is `{ rootAlias? } & DialectOptions`,
        // so a hand-picked subset silently drops any option added later
        // (this is how `mod` went missing here while `FiltersAdapter`
        // itself supported it all along).
        this.filters = this.createFiltersAdapter(this.relations, options);

        this.pagination = new PaginationAdapter();

        this.sorts = this.createSortsAdapter(this.relations, {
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
     * The fields adapter of the root adapter. Override it (and its
     * filters/sorts siblings) to swap in a subclass, one mapping
     * property names to columns through `resolveFieldName`, say. Called
     * from the constructor: read nothing but the arguments.
     */
    protected createFieldsAdapter(relations: RelationsAdapter, options: FieldsContainerOptions) : FieldsAdapter {
        return new FieldsAdapter(relations, options);
    }

    /**
     * The filters adapter of the root adapter (see `createFieldsAdapter()`).
     */
    protected createFiltersAdapter(relations: RelationsAdapter, options: FiltersContainerOptions) : FiltersAdapter {
        return new FiltersAdapter(relations, options);
    }

    /**
     * The sorts adapter of the root adapter (see `createFieldsAdapter()`).
     */
    protected createSortsAdapter(relations: RelationsAdapter, options: SortsContainerOptions) : SortsAdapter {
        return new SortsAdapter(relations, options);
    }

    /**
     * Whether the field path `path` names a relation the schema of its
     * records declares (`relations`, `schemaMapping`), through the
     * `schema` and `registry` options: plain SQL knows no columns, so
     * without them a field is always a column.
     *
     * @internal
     */
    protected isSchemaRelation(path: string) : boolean {
        const { schema, registry } = this.options;
        const segments = toIssuePath(path);
        const name = segments.pop();

        let current = typeof schema === 'string' ? registry?.get(schema) : schema;

        for (const segment of segments) {
            current = current && registry ? registry.get(current.mapSchema(segment)) : undefined;
        }

        return !!current && typeof name === 'string' && current.hasRelationDeclaration(name);
    }

    /**
     * Bind the key resolvers to a read (`KeyResolverRegistry.bindRead`):
     * the adapter's and the read's `keyResolvers`, and the adapter's
     * `schema` and `registry` options. A read with `clear: false`
     * continues the previous one, with its key resolvers and its schema.
     * The sub-adapters read keys through the answer, undefined without
     * resolvers; nothing of a read survives the next one.
     *
     * @internal
     */
    protected bindKeyResolverRegistry(
        options: ExecuteOptions,
    ) : KeyResolverRegistry<SqlKeyContext, SqlKeyResolver> | undefined {
        const base = (options.clear === false ? this.readKeyResolverRegistry : undefined) ?? this.keyResolverRegistry;
        const read = base.bindRead({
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

        const keyResolverRegistry = this.bindKeyResolverRegistry(options);

        if (keyResolverRegistry) {
            assertKeyUsage(query, (name) => keyResolverRegistry.resolve(name));
        }

        if (options.clear ?? true) {
            this.clear();
        }

        query.accept(new QueryVisitor(this, { caseSensitive: options.caseSensitive }));

        const [where, params] = this.filters.getQueryAndParameters();
        const columns = this.fields.getColumns();
        const includes = this.relations.getIncludedPaths();

        // a relation a field names itself is read whole (#1075): a column
        // of it the fieldset picks besides would narrow it.
        for (const path of includes) {
            if (!this.relations.isWhole(path)) {
                continue;
            }

            const prefix = `${this.fields.escapeField(this.relations.buildAlias(path))}.`;

            for (let i = columns.length - 1; i >= 0; i--) {
                if ((columns[i] as string).startsWith(prefix)) {
                    columns.splice(i, 1);
                }
            }
        }

        this.fields.narrowRootForRelationPicks(columns);

        // before the relations are read: a reference appended for a
        // relation's load registers that relation's join.
        const loads = keyResolverRegistry ? this.buildLoadStatements(columns) : undefined;

        this.assertNoAliasShadow(columns);

        return {
            columns,
            where,
            params,
            orderBy: this.sorts.getOrderBy(),
            limit: this.pagination.limit,
            offset: this.pagination.offset,
            relations: this.relations.getPaths(),
            includes,
            ...(loads ? { loads } : {}),
        };
    }

    /**
     * An unqualified ORDER BY name resolves to an output alias first, so
     * a sort column named like the alias of another selected column (a
     * mapped column without `rootAlias`) would order by that column.
     * Without a qualifier to tell them apart, it is refused
     * (`featureUnsupported('sorts:alias-shadow')`).
     *
     * @internal
     */
    protected assertNoAliasShadow(columns: string[]) : void {
        const aliases = new Set<string>();

        for (const column of columns) {
            const alias = this.fields.getColumnAlias(column);

            if (alias) {
                aliases.add(alias);
            }
        }

        for (const column of this.sorts.getOrderByColumns()) {
            if (aliases.has(column)) {
                throw AdapterError.featureUnsupported(
                    'sorts:alias-shadow',
                    `The sort column ${column} is unqualified and names the alias of another selected column, ` +
                    'which the database would order by instead: set the rootAlias option.',
                );
            }
        }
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
        this.bindKeyResolverRegistry(options);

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
            // a grouped read hydrates no relation.
            includes: [],
        };
    }
}
