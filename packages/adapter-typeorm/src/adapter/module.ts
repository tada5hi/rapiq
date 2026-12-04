/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyValueSourceRegistry, IQuery } from '@rapiq/core';
import {
    AdapterError,
    KeyValueSourceRegistry,
    assertGroupedQuery,
    isGroupedQuery,
} from '@rapiq/core';
import type { ExecuteOptions, IRootAdapter } from '@rapiq/adapter-sql';
import {
    FiltersVisitor,
    QueryVisitor,
    buildGroupedClauses,
    normalizeGroupedRows,
} from '@rapiq/adapter-sql';
import type { EntityMetadata, SelectQueryBuilder } from 'typeorm';
// not re-exported from the typeorm root; the column alias of TypeORM's
// paging query must match its own computation (long names are hashed)
import { DriverUtils } from 'typeorm/driver/DriverUtils.js';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata.js';
import { resolveQueryDialect } from '../dialect';
import { RelationsAdapter } from './relations';
import { FieldsAdapter } from './fields';
import { FiltersAdapter } from './filters';
import type { TypeormKeyValueSource } from './key-value';
import { findKeyValueEmbeddedProperties, isKeyValueRelationProperty } from './key-value/column';
import { createKeyValueHydrate } from './key-value/hydrate';
import { expandKeyValueOwner, findRelationPathMetadata, resolveKeyValueOwner } from './key-value/owner';
import { SortsAdapter } from './sort';
import type { TypeormAdapterOptions, TypeormAdapterOutput, TypeormGroupedOutput } from './types';
import { PaginationAdapter } from './pagination';

/**
 * Entities carry the parent id under the bare parent key, so a parent
 * key inside an embedded (`profile.code`) is refused.
 */
function assertParentKey(parentKey: string | undefined) {
    if (parentKey && parentKey.includes('.')) {
        throw AdapterError.featureUnsupported('key-value:embedded-parent-key');
    }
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
     * One registry per adapter, shared by every sub-adapter and by the
     * filters of the to-many `EXISTS` subquery.
     */
    protected readonly keyValueSourceRegistry : IKeyValueSourceRegistry<TypeormKeyValueSource> | undefined;

    constructor(options: TypeormAdapterOptions) {
        this.options = options;
        this.queryBuilder = options.queryBuilder;
        this.keyValueSourceRegistry = this.buildKeyValueSourceRegistry(options.keyValueSources);

        this.relations = new RelationsAdapter(options.queryBuilder, options.relations);
        // a relation a key-value mount serves is loaded, never joined.
        this.relations.setKeyValueSourceRegistry(this.keyValueSourceRegistry);
        this.fields = new FieldsAdapter(options.queryBuilder, this.relations);
        this.fields.setKeyValueSourceRegistry(this.keyValueSourceRegistry);
        this.filters = new FiltersAdapter(options.queryBuilder, this.relations);
        this.filters.setKeyValueSourceRegistry(this.keyValueSourceRegistry);
        this.pagination = new PaginationAdapter(options.queryBuilder);
        this.sorts = new SortsAdapter(options.queryBuilder, this.relations);
        this.sorts.setKeyValueSourceRegistry(this.keyValueSourceRegistry);
    }

    /**
     * Build the registry. A `foreignKey` must be a column property of
     * the target, not a relation, and neither it nor `keyColumn` or
     * `valueColumn` may be an embedded path. With root metadata, each
     * table belongs to its owner (`parent`, else the many-to-one
     * relation of its target joined on `foreignKey`, else the root) and
     * serves every scope reaching that owner: the root, or a relation
     * path whose target is the owner or an entity inheriting from it
     * (single-table inheritance). A table of an owner the query never
     * reaches is ignored. A table without `parentKey` correlates
     * on its owner's single primary column, and a served key its owner
     * stores itself (a column or a relation) is refused.
     */
    protected buildKeyValueSourceRegistry(
        tables: TypeormKeyValueSource<any>[] | undefined,
    ) : IKeyValueSourceRegistry<TypeormKeyValueSource> | undefined {
        if (!tables) {
            return undefined;
        }

        const { connection } = this.queryBuilder;

        for (const table of tables) {
            if (findKeyValueEmbeddedProperties(table).length > 0) {
                throw AdapterError.featureUnsupported('key-value:embedded-column');
            }

            if (typeof table.target !== 'undefined' && connection.hasMetadata(table.target)) {
                const target = connection.getMetadata(table.target);

                if (isKeyValueRelationProperty(target, table.foreignKey)) {
                    throw AdapterError.featureUnsupported('key-value:relation-foreign-key');
                }

                // the loads read the stored name off each row by its
                // property, which a relation leaves unset.
                if (isKeyValueRelationProperty(target, table.keyColumn || 'name')) {
                    throw AdapterError.featureUnsupported('key-value:relation-key-column');
                }
            }
        }

        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            tables.forEach((table) => assertParentKey(table.parentKey));

            return new KeyValueSourceRegistry(tables);
        }

        const root = mainAlias.metadata;
        const owners = new Map<TypeormKeyValueSource, EntityMetadata[]>();

        const items = tables.map((table) => {
            const owner = resolveKeyValueOwner(connection, table) ?? root;
            let item : TypeormKeyValueSource = table;

            if (table.parentKey) {
                assertParentKey(table.parentKey);
            } else {
                if (owner.primaryColumns.length !== 1) {
                    throw AdapterError.featureUnsupported('key-value:composite-key');
                }

                const parentKey = owner.primaryColumns[0]!.propertyPath;

                assertParentKey(parentKey);

                item = { ...table, parentKey };
            }

            owners.set(item, expandKeyValueOwner(connection, owner));

            return item;
        });

        const scopes = new Map<string, EntityMetadata | undefined>();
        const registry = new KeyValueSourceRegistry(items, {
            ownersOf: (item) => owners.get(item) || [],
            ownerAt: (scope) => {
                if (!scopes.has(scope)) {
                    scopes.set(scope, findRelationPathMetadata(root, scope));
                }

                return scopes.get(scope);
            },
        });

        for (const owner of new Set(owners.values().toArray().flat())) {
            registry.assertNoOverlap([
                ...owner.columns.map((column) => column.propertyPath),
                ...owner.relations.map((relation) => relation.propertyName),
            ], owner);
        }

        return registry;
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
        options: ExecuteOptions = {},
    ) : TypeormAdapterOutput {
        // checked before clear(): a refused query leaves the bound
        // builder exactly as the caller handed it over.
        if (isGroupedQuery(query)) {
            throw AdapterError.featureUnsupported('groups');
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
        this.projectPagingColumns();

        return {
            pagination: {
                limit: this.pagination.limit,
                offset: this.pagination.offset,
            },
            hydrate: this.keyValueSourceRegistry ?
                createKeyValueHydrate({
                    queryBuilder: this.queryBuilder,
                    registry: this.keyValueSourceRegistry,
                    selections: this.fields.getKeyValueSelections(),
                    added: this.fields.getKeyValueParentKeys(),
                }) :
                async () => {},
        };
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
        options: ExecuteOptions = {},
    ) : TypeormGroupedOutput {
        assertGroupedQuery(query);

        // a caller's GROUP BY (a per-entity dedupe, say) would silently
        // turn every group into a per-entity group. Checked before
        // clear(), so a refused query leaves the builder untouched.
        if (this.queryBuilder.expressionMap.groupBys.length > 0) {
            throw AdapterError.featureUnsupported('groups:builder');
        }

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
    protected buildExistsFilter(query: IQuery, options: ExecuteOptions) : SelectQueryBuilder<any> | undefined {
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

        relations.setKeyValueSourceRegistry(this.keyValueSourceRegistry);

        const filters = new FiltersAdapter(queryBuilder, relations);

        // served keys correlate with this builder's own alias.
        filters.setKeyValueSourceRegistry(this.keyValueSourceRegistry);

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
