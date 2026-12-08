/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IQuery,
    ObjectLiteral,
    PathKey,
    Schema,
} from '@rapiq/core';
import {
    AdapterError,
    assertGroupedQuery,
    assertKeyUsage,
    hasFieldConditions,
    isGroupedQuery,
} from '@rapiq/core';
import {
    KeyLoadSet,
    KeyResolverRegistry,
    removePathKeys,
} from '@rapiq/adapter-kit';
import { applyFieldConditions } from '@rapiq/adapter-memory';
import type { ExecuteOptions, IRootAdapter } from '@rapiq/adapter-sql';
import {
    FiltersVisitor,
    QueryVisitor,
    buildGroupedClauses,
    normalizeGroupedRows,
} from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
// not re-exported from the typeorm root; the column alias of TypeORM's
// paging query must match its own computation (long names are hashed)
import { DriverUtils } from 'typeorm/driver/DriverUtils.js';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata.js';
import { resolveQueryDialect } from '../dialect';
import { findRelationPathMetadata } from './metadata';
import { RelationsAdapter } from './relations';
import { FieldsAdapter } from './fields';
import { FiltersAdapter } from './filters';
import { isTypeormKeyTableResolver } from './key-value';
import type { TypeormKeyContext, TypeormKeyResolver } from './keys';
import { SortsAdapter } from './sort';
import type { TypeormAdapterOptions, TypeormAdapterOutput, TypeormGroupedOutput } from './types';
import { PaginationAdapter } from './pagination';

/**
 * Whether the entities at the relation path `key.path` of the builder's
 * root store `key.name` themselves: a column (an embedded one by its
 * property path) or a relation. A relation to the rows of the claiming
 * key table resolver is left to its prefix: a prefix named like it reads
 * those very rows as a map.
 */
function isStoredKey(queryBuilder: SelectQueryBuilder<any>, key: PathKey, resolver: TypeormKeyResolver) : boolean {
    const { mainAlias } = queryBuilder.expressionMap;

    if (!mainAlias || !mainAlias.hasMetadata) {
        return false;
    }

    const metadata = findRelationPathMetadata(mainAlias.metadata, key.path);

    if (!metadata) {
        return false;
    }

    if (metadata.findColumnWithPropertyPath(key.name)) {
        return true;
    }

    const relation = metadata.findRelationWithPropertyPath(key.name);

    if (!relation) {
        return false;
    }

    return !isTypeormKeyTableResolver(resolver) ||
        resolver.source.mount.prefix !== key.name ||
        !queryBuilder.connection.hasMetadata(resolver.target) ||
        relation.inverseEntityMetadata !== queryBuilder.connection.getMetadata(resolver.target);
}

export class TypeormAdapter implements IRootAdapter<TypeormAdapterOutput> {
    public readonly relations : RelationsAdapter;

    public readonly fields : FieldsAdapter;

    public readonly filters : FiltersAdapter;

    public readonly pagination : PaginationAdapter;

    public sorts : SortsAdapter;

    protected readonly queryBuilder : SelectQueryBuilder<any>;

    protected readonly options : TypeormAdapterOptions;

    /**
     * The adapter's own key resolvers, checked when it was constructed.
     */
    protected readonly keyResolverRegistry : KeyResolverRegistry<TypeormKeyContext, TypeormKeyResolver>;

    /**
     * The last read, bound to the schema of its entities with or without
     * key resolvers: the read a `clear: false` read continues. Its key
     * resolvers are shared by every sub-adapter and by the filters of
     * the to-many `EXISTS` subquery.
     *
     * @internal
     */
    protected readKeyResolverRegistry : KeyResolverRegistry<TypeormKeyContext, TypeormKeyResolver> | undefined;

    constructor(options: TypeormAdapterOptions) {
        this.options = options;
        this.queryBuilder = options.queryBuilder;

        this.relations = new RelationsAdapter(options.queryBuilder, options.relations);
        this.fields = new FieldsAdapter(options.queryBuilder, this.relations);
        this.filters = new FiltersAdapter(options.queryBuilder, this.relations);
        this.pagination = new PaginationAdapter(options.queryBuilder);
        this.sorts = new SortsAdapter(options.queryBuilder, this.relations);

        this.keyResolverRegistry = new KeyResolverRegistry<TypeormKeyContext, TypeormKeyResolver>(options.keyResolvers ?? {}, {
            context: (path) => this.filters.keyContext(path),
            isRelationPath: (path) => this.relations.isRelationPath(path),
            // a resolver claiming a column or a relation of an entity is
            // refused when the key is read, or when the entity is read
            // whole.
            isStored: (key, resolver) => isStoredKey(this.queryBuilder, key, resolver),
        });

        // a resolver checks its declaration against the builder's
        // metadata and the others of its schema once: two key table
        // resolvers serving one name, say.
        this.keyResolverRegistry.validate();
    }

    /**
     * Bind the key resolvers to a read (`KeyResolverRegistry.bindRead`),
     * in every entry point: the adapter's and the read's `keyResolvers`,
     * and the adapter's `schema` and `registry` options. A read with
     * `clear: false` continues the previous one, with its key resolvers
     * and its schema. The sub-adapters read keys through
     * the answer (a relation path a resolver claims is loaded, never
     * joined), undefined without resolvers; nothing of a read survives
     * the next one.
     *
     * @internal
     */
    protected bindKeyResolverRegistry(
        options: ExecuteOptions<TypeormKeyResolver>,
    ) : KeyResolverRegistry<TypeormKeyContext, TypeormKeyResolver> | undefined {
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

    /**
     * @deprecated use {@link TypeormAdapter.sorts}. Removed in 3.0.
     */
    get sort() : SortsAdapter {
        return this.sorts;
    }

    /**
     * @deprecated use {@link TypeormAdapter.sorts}. Removed in 3.0.
     */
    set sort(value: SortsAdapter) {
        this.sorts = value;
    }

    clear() {
        this.fields.clear();
        this.filters.clear();
        this.pagination.clear();
        this.sorts.clear();
        this.relations.clear();
    }

    /**
     * Walk `query` into the sub-adapters and apply the accumulated state
     * to the queryBuilder query builder (bound at construction).
     */
    execute(
        query: IQuery,
        options: ExecuteOptions<TypeormKeyResolver> = {},
    ) : TypeormAdapterOutput {
        // checked before clear(): a refused query leaves the bound
        // builder exactly as the caller handed it over.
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

        // a filter tree across a to-many relation constrains the root
        // rows only (rapiq#810): rendered as a correlated EXISTS, its
        // joins never reach the bound builder, so an included relation
        // keeps all of its rows and no root row repeats under paging.
        // The query's filters go to the subquery or to this adapter,
        // never both: state accumulated here under `clear: false` still
        // applies to the bound builder below.
        const exists = this.buildExistsFilter(query, options);

        const visitor = new QueryVisitor(this, { caseSensitive: options.caseSensitive });

        if (exists) {
            // QueryVisitor.visitQuery without the filters.
            query.relations.accept(visitor.relations);
            query.fields.accept(visitor.fields);
            query.pagination.accept(visitor.pagination);
            query.sorts.accept(visitor.sorts);
        } else {
            query.accept(visitor);
        }

        // ordering is load-bearing: fields.execute() calls queryBuilder.select()
        // (which resets the select list), while relations.execute() *appends*
        // join-and-selected relation columns, so fields must run first.
        this.fields.execute();
        this.filters.execute();

        if (exists) {
            this.queryBuilder.andWhereExists(exists);
        }

        this.pagination.execute();
        this.sorts.execute();
        this.relations.execute();

        // after the joins: an onJoin hook may select a load column the
        // key loads need.
        this.fields.completeKeyLoadPlan();
        this.fields.selectRequiredColumns((path) => this.resolvePathSchema(path));
        this.projectPagingColumns();

        return {
            pagination: {
                limit: this.pagination.limit,
                offset: this.pagination.offset,
            },
            hydrate: this.buildHydrate(),
        };
    }

    /**
     * Read the entities `query` selects in one step: `execute()` on the
     * bound query builder, `getMany()`, `hydrate()` and the post-fetch
     * pass of the field conditions (`applyFieldConditions` of
     * `@rapiq/adapter-memory`), which hides the values a field condition
     * or a name suffix condition denies. A grouped query is refused like
     * by `execute()`; run it through `executeGrouped()`.
     *
     * Use `execute()` for a fetch of your own (raw rows, a stream, more
     * conditions on the builder); `hydrate()` and the post-fetch pass
     * are then yours to run.
     */
    async findMany<T extends ObjectLiteral = ObjectLiteral>(
        query: IQuery,
        options: ExecuteOptions<TypeormKeyResolver> = {},
    ) : Promise<T[]> {
        const output = this.execute(query, options);
        const entities = await this.queryBuilder.getMany();

        return this.complete<T>(query, entities, output, options);
    }

    /**
     * {@link findMany} plus the number of entities matching the query's
     * filters (and the builder's own conditions) BEFORE pagination: the
     * total a response meta block reports. Runs `getManyAndCount()`.
     */
    async findManyAndCount<T extends ObjectLiteral = ObjectLiteral>(
        query: IQuery,
        options: ExecuteOptions<TypeormKeyResolver> = {},
    ) : Promise<[T[], number]> {
        const output = this.execute(query, options);
        const [entities, total] = await this.queryBuilder.getManyAndCount();

        return [await this.complete<T>(query, entities, output, options), total];
    }

    /**
     * Mount the keys of the key resolvers, hide what the field conditions
     * deny, then remove the columns selected only as their operands, and
     * the `select: false` required columns added to a level read whole.
     *
     * @internal
     */
    protected async complete<T extends ObjectLiteral>(
        query: IQuery,
        entities: T[],
        output: TypeormAdapterOutput,
        options: ExecuteOptions<TypeormKeyResolver>,
    ) : Promise<T[]> {
        await output.hydrate(entities);

        let records = entities;

        if (hasFieldConditions(query.fields)) {
            records = applyFieldConditions(query.fields, entities, { caseSensitive: options.caseSensitive });

            // the builder still holds the joins and the select of this read
            removePathKeys(records, this.fields.getOperandKeys());
        }

        removePathKeys(records, this.fields.getRequiredKeys());

        return records;
    }

    /**
     * The schema of the records at the relation path `path` (`''` for
     * the root): the `schema` option, and the related schemas through
     * the `registry` (`SchemaRegistry.resolve()`).
     *
     * @internal
     */
    protected resolvePathSchema(path: string) : Schema | undefined {
        const { schema, registry } = this.options;

        if (!schema) {
            return undefined;
        }

        if (path.length === 0) {
            return typeof schema === 'string' ? registry?.get(schema) : schema;
        }

        return registry?.resolve(schema, path);
    }

    /**
     * Build `hydrate()`: the key loads of the last execute(), one after
     * the other, each read (`fetch`, on the bound builder's connection and
     * query runner for a key table) with the references of the entities
     * its path reaches from the root entities once the earlier loads
     * mounted, then mounted by its resolver. A failing read or mount
     * drops the keys appended to the select for the loads from the
     * entities.
     */
    protected buildHydrate() : TypeormAdapterOutput['hydrate'] {
        if (!this.readKeyResolverRegistry || this.readKeyResolverRegistry.isEmpty()) {
            return async () => {};
        }

        const set = new KeyLoadSet(this.fields.getKeyLoadPlan());

        return (entities) => set.hydrate(entities, async (item, referenceIds) => (item.load.fetch ?
            item.load.fetch(referenceIds) :
            []));
    }

    /**
     * Apply a grouped query (groups and/or aggregates) to the bound
     * builder: the select list becomes the output keys, the GROUP BY
     * repeats the group expressions, filters narrow the rows with
     * `andWhere`, and pagination counts groups with LIMIT/OFFSET. Run
     * `getRawMany()` afterwards and pass the rows to `normalize`.
     * Included relations are not joined (as in adapter-sql): a to-many
     * hydration join would multiply every aggregate. A relation a filter
     * traverses is joined and never hydrated: the select list is rebuilt
     * after the joins. Filters that traverse a to-many relation are
     * rendered as a correlated `EXISTS` instead, so no join row reaches
     * the grouping.
     */
    executeGrouped(
        query: IQuery,
        options: ExecuteOptions<TypeormKeyResolver> = {},
    ) : TypeormGroupedOutput {
        assertGroupedQuery(query);

        // a caller's GROUP BY (a per-entity dedupe, say) would silently
        // turn every group into a per-entity group. Checked before
        // clear(), so a refused query leaves the builder untouched.
        if (this.queryBuilder.expressionMap.groupBys.length > 0) {
            throw AdapterError.featureUnsupported('groups:builder');
        }

        this.bindKeyResolverRegistry(options);

        if (options.clear ?? true) {
            this.clear();
        }

        const clauses = buildGroupedClauses(
            query,
            this.filters,
            resolveQueryDialect(this.queryBuilder).bucket,
        );

        // a to-many join repeats each root row per related row, which
        // inflates count and sum; groups alone only collapse duplicates.
        // A join the caller made, or one accumulated here under
        // `clear: false`, is not ours to rewrite. Checked before anything
        // is joined, so a refused query leaves the builder untouched. An
        // entity join (`leftJoin(Entity, alias, condition)`) carries no
        // relation metadata and cannot be classified.
        const aggregated = !!query.aggregates && query.aggregates.value.length > 0;

        if (aggregated && (this.relations.joinsToMany() || this.hasToManyJoin())) {
            throw AdapterError.featureUnsupported('aggregates:fan-out');
        }

        // the query's filters go to the subquery or to this adapter, never
        // both: state accumulated here under `clear: false` still applies
        // to the bound builder below.
        const exists = this.buildExistsFilter(query, options);

        const visitor = new QueryVisitor(this, { caseSensitive: options.caseSensitive });

        if (!exists) {
            query.filters.accept(visitor.filters);
        }

        query.pagination.accept(visitor.pagination);

        // joins run before the select list and the GROUP BY are
        // rebuilt below: select([]) drops the columns a hydrating join
        // added, and groupBy() drops an onJoin hook's addGroupBy (a
        // per-entity dedupe), so neither can change the grain.
        this.relations.execute();

        // an onJoin hook may itself have joined a to-many relation.
        if (aggregated && this.hasToManyJoin()) {
            throw AdapterError.featureUnsupported('aggregates:fan-out');
        }

        this.queryBuilder.select([]);

        for (const select of clauses.selects) {
            this.queryBuilder.addSelect(select.expression, select.key);
        }

        this.queryBuilder.groupBy();

        for (const expression of clauses.groupBy) {
            this.queryBuilder.addGroupBy(expression);
        }

        this.filters.execute();

        if (exists) {
            this.queryBuilder.andWhereExists(exists);
        }

        // LIMIT/OFFSET count groups. take/skip would switch typeorm to
        // its two-query entity pagination as soon as anything is joined,
        // and a caller's own paging would cap the groups: only the
        // query's pagination applies.
        this.queryBuilder.take(undefined).skip(undefined);
        this.queryBuilder.limit(undefined).offset(undefined);

        if (typeof this.pagination.limit !== 'undefined') {
            this.queryBuilder.limit(this.pagination.limit);
        }

        if (typeof this.pagination.offset !== 'undefined') {
            this.queryBuilder.offset(this.pagination.offset);
        }

        // typeorm resolves a key equal to a select alias and escapes it.
        this.queryBuilder.orderBy();

        for (const sort of clauses.orderBy) {
            this.queryBuilder.addOrderBy(sort.key, sort.direction);
        }

        return {
            pagination: {
                limit: this.pagination.limit,
                offset: this.pagination.offset,
            },
            normalize: (rows) => normalizeGroupedRows(query, rows),
        };
    }

    /**
     * TypeORM pages a joined read (`take`/`skip` plus a join) in two
     * queries; the first selects the root primary key and every ORDER BY
     * column from the original query as a derived table, so each must be
     * projected there even when the fieldset leaves it out (rapiq#1038).
     * They are added as raw selections under TypeORM's own column alias:
     * the paging query finds them, while entity hydration (which only
     * maps `alias` and `alias.property` selections) never serves them.
     *
     * @internal
     */
    protected projectPagingColumns() : void {
        const { expressionMap } = this.queryBuilder;

        // the same condition TypeORM's executeEntitiesAndRawResults() uses
        if ((!expressionMap.skip && !expressionMap.take) || expressionMap.joinAttributes.length === 0) {
            return;
        }

        const { mainAlias } = expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            return;
        }

        const columns : [string, ColumnMetadata][] = mainAlias.metadata.primaryColumns
            .map((column) => [mainAlias.name, column]);

        for (const key of Object.keys(expressionMap.allOrderBys)) {
            const index = key.indexOf('.');
            const alias = index === -1 ?
                undefined :
                expressionMap.aliases.find((item) => item.name === key.substring(0, index));

            if (!alias || !alias.hasMetadata) {
                continue;
            }

            const path = key.substring(index + 1);
            const column = alias.metadata.findColumnWithPropertyPath(path) ??
                alias.metadata.findColumnWithDatabaseName(path);

            if (column) {
                columns.push([alias.name, column]);
            }
        }

        const selections = new Set(expressionMap.selects.map((select) => select.selection));
        const projected = new Set(expressionMap.selects.map((select) => select.aliasName));

        for (const [aliasName, column] of columns) {
            // a whole-alias selection maps every column onto the entity, so a
            // `select: false` column must not be projected raw for it: that
            // would serve the column. TypeORM leaves such a column out of the
            // alias-wide select, so sorting on it there stays unsupported.
            if (selections.has(aliasName) || selections.has(`${aliasName}.${column.propertyPath}`)) {
                continue;
            }

            const columnAlias = DriverUtils.buildAlias(
                this.queryBuilder.connection.driver,
                undefined,
                aliasName,
                column.databaseName,
            );

            if (projected.has(columnAlias)) {
                continue;
            }

            projected.add(columnAlias);

            this.queryBuilder.addSelect(
                `${this.queryBuilder.escape(aliasName)}.${this.queryBuilder.escape(column.databaseName)}`,
                columnAlias,
            );
        }
    }

    /**
     * A root row matches a filter across a to-many relation when one of
     * its join rows satisfies the whole tree, so such a tree is rendered
     * into a builder of its own over the root entity, correlated with the
     * bound builder on every primary key column, for `andWhereExists`:
     * no join row reaches the grouping, the hydrated includes or the
     * pagination. One rule for record reads and every grouped query,
     * aggregates or not: an included relation keeps all of its rows
     * (rapiq#1006), and groups alone no longer join rows only to
     * collapse them again. The joins the filters
     * need and the onJoin hooks (a tenant or authorization condition on a
     * joined relation, say) apply inside it, with the same relations
     * options. Undefined for a tree without to-many traversal: a to-one
     * join repeats no row, so it stays a plain join on the bound builder.
     */
    protected buildExistsFilter(query: IQuery, options: ExecuteOptions<TypeormKeyResolver>) : SelectQueryBuilder<any> | undefined {
        const { expressionMap } = this.queryBuilder;

        if (!expressionMap.mainAlias || !expressionMap.mainAlias.hasMetadata) {
            return undefined;
        }

        const { alias } = this.queryBuilder;
        const { metadata } = expressionMap.mainAlias;
        const subAlias = `${alias}_exists`;

        // seeded with the bound builder's parameters, the filters below
        // pick a namespace no parameter already there uses: they are
        // merged into that builder by andWhereExists.
        const queryBuilder = this.queryBuilder.createQueryBuilder()
            .from(metadata.target, subAlias)
            .setParameters(this.queryBuilder.getParameters());

        // typeorm reads it when it joins, and for the main alias; the
        // served-key filters read it while rendering.
        if (expressionMap.withDeleted) {
            queryBuilder.withDeleted();
        }

        const relations = new RelationsAdapter(queryBuilder, this.options.relations);
        const keyResolverRegistry = this.readKeyResolverRegistry && !this.readKeyResolverRegistry.isEmpty() ?
            this.readKeyResolverRegistry :
            undefined;

        relations.setKeyResolverRegistry(keyResolverRegistry);

        const filters = new FiltersAdapter(queryBuilder, relations);

        // claimed keys correlate with this builder's own alias.
        filters.setKeyResolverRegistry(keyResolverRegistry);

        query.filters.accept(new FiltersVisitor(filters, { caseSensitive: options.caseSensitive }));

        if (!relations.joinsToMany()) {
            return undefined;
        }

        relations.execute();

        // after the joins, so a hook calling where() cannot drop it.
        for (const column of metadata.primaryColumns) {
            const name = queryBuilder.escape(column.databaseName);

            queryBuilder.andWhere(`${queryBuilder.escape(subAlias)}.${name} = ${queryBuilder.escape(alias)}.${name}`);
        }

        filters.execute();

        return queryBuilder;
    }

    protected hasToManyJoin() : boolean {
        return this.queryBuilder.expressionMap.joinAttributes.some(
            (join) => !!join.relation &&
                (join.relation.isOneToMany || join.relation.isManyToMany),
        );
    }
}
