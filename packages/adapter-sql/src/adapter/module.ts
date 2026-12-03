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

import type { ICondition, IQuery, ObjectLiteral } from '@rapiq/core';
import { AdapterError, isGroupedQuery } from '@rapiq/core';
import { ParamPlaceholderIndexer } from '../helpers';
import { FiltersVisitor, QueryVisitor } from '../visitor';


import { FieldsAdapter } from './fields';
import { FiltersAdapter } from './filters';
import { buildGroupedClauses } from './grouped';
import type {
    IKeyValueTableRegistry,
    KeyValueLoad,
    KeyValueLoadParents,
    KeyValueTable,
} from './key-value';
import { KeyValueTableRegistry } from './key-value';
import { createKeyValueLoad } from './key-value/load/module';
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
     * One registry per adapter, shared by every sub-adapter.
     */
    protected readonly keyValueTableRegistry : IKeyValueTableRegistry<KeyValueTable> | undefined;

    // -----------------------------------------------------------

    constructor(options: AdapterOptions) {
        this.options = options;
        this.keyValueTableRegistry = options.keyValueTables ?
            new KeyValueTableRegistry(options.keyValueTables) :
            undefined;

        this.relations = new RelationsAdapter({
            join: () => true,
            relationAlias: options.relationAlias,
        });
        this.relations.setKeyValueTableRegistry(this.keyValueTableRegistry);
        this.fields = new FieldsAdapter(this.relations, {
            escapeField: options.escapeField,
            rootAlias: options.rootAlias,
        });
        this.fields.setKeyValueTableRegistry(this.keyValueTableRegistry);

        // forward the full DialectOptions rather than hand-picking known
        // members: FiltersContainerOptions is `{ rootAlias? } & DialectOptions`,
        // so a hand-picked subset silently drops any option added later
        // (this is how `mod` went missing here while `FiltersAdapter`
        // itself supported it all along).
        this.filters = new FiltersAdapter(this.relations, { ...options, keyValueTables: undefined });
        this.filters.setKeyValueTableRegistry(this.keyValueTableRegistry);

        this.pagination = new PaginationAdapter();

        this.sorts = new SortsAdapter(this.relations, {
            escapeField: options.escapeField,
            rootAlias: options.rootAlias,
        });
        this.sorts.setKeyValueTableRegistry(this.keyValueTableRegistry);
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

        if (options.clear ?? true) {
            this.clear();
        }

        query.accept(new QueryVisitor(this, { caseSensitive: options.caseSensitive }));

        const [where, params] = this.filters.getQueryAndParameters();
        const columns = this.fields.getColumns();

        const output : SqlFragments = {
            columns,
            where,
            params,
            orderBy: this.sorts.getOrderBy(),
            limit: this.pagination.limit,
            offset: this.pagination.offset,
            relations: this.relations.getPaths(),
        };

        if (this.keyValueTableRegistry) {
            output.loads = this.buildKeyValueLoads(this.keyValueTableRegistry, columns);
        }

        return output;
    }

    /**
     * One load per key-value table with names to read (see
     * `FieldsBaseAdapter.planKeyValueLoads`).
     */
    protected buildKeyValueLoads(registry: IKeyValueTableRegistry<KeyValueTable>, columns: string[]) : KeyValueLoad[] {
        const { items } = this.fields.planKeyValueLoads<KeyValueTable>(columns);
        const parents : KeyValueLoadParents = {
            appended: items.filter((item) => item.appended).map((item) => item.parentKey),
            pending: items.length,
            dropped: new WeakMap<ObjectLiteral, ObjectLiteral>(),
        };

        return items.map((item) => createKeyValueLoad(registry, item.selection, {
            escapeField: this.options.escapeField,
            paramPlaceholder: this.options.paramPlaceholder,
            renderCondition: (table, condition, offset) => this.renderKeyValueCondition(table, condition, offset),
            parents,
        }));
    }

    /**
     * Render a key-value table condition on the table's bare columns
     * through the filters visitor, so it follows the same plan rules as
     * in the filter `exists`, case-sensitively like there.
     */
    protected renderKeyValueCondition(
        table: KeyValueTable,
        condition: ICondition,
        offset: number,
    ) : [string, unknown[]] {
        const filters = new FiltersAdapter(this.relations, {
            ...this.options,
            rootAlias: undefined,
            keyValueTables: undefined,
        });

        filters.setLastPlaceholderIndexer(new ParamPlaceholderIndexer(offset));

        const scope = filters.createKeyValueScope(table);

        new FiltersVisitor(scope, { caseSensitive: true }).visitFilters(condition);

        return scope.getQueryAndParameters();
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
