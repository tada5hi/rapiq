/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IField, IQuery, IQueryVisitor } from '@rapiq/core';
import {
    AdapterError,
    FieldOperator,
    assertKeyValueUsage,
    isGroupedQuery,
    selectKeyValueLoads,
} from '@rapiq/core';
import type { DrizzleKeyValueLoad, DrizzleKeyValueRegistry } from '../key-value';
import {
    createKeyValueHydrate,
    createKeyValueRegistry,
} from '../key-value';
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
    SelectionKeyValue,
    SelectionKeyValueLoad,
    Where,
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
 * // mounts served key-value names, a no-op without `keyValueSources`
 * await hydrate(users);
 * ```
 */
export class DrizzleAdapter<
    CONFIG extends FindManyConfig = FindManyConfig,
> implements IQueryVisitor<DrizzleAdapterOutput<CONFIG>> {
    protected renderer : WhereRenderer;

    protected options : DrizzleAdapterOptions;

    protected keyValues : DrizzleKeyValueRegistry | undefined;

    constructor(options: DrizzleAdapterOptions) {
        this.options = options;

        this.keyValues = createKeyValueRegistry(options.keyValueSources, options.metadata);
        this.renderer = new WhereRenderer(
            options.metadata,
            resolveProviderOptions(options.provider),
            this.keyValues,
        );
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

        if (this.keyValues) {
            assertKeyValueUsage(this.keyValues, query);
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

        const relationPaths = collectRelationPaths(query.relations, this.keyValues);
        const [keyValue, loads] = this.planKeyValueLoads(query, relationPaths);

        Object.assign(
            produced,
            buildSelection(
                query.fields,
                relationPaths,
                this.options.metadata,
                keyValue,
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
            hydrate: createKeyValueHydrate(this.keyValues, loads),
        };
    }

    /**
     * The source relations to load for the key-value loads of a query
     * (see `keyValueSources`). The relation is kept on the records when
     * the query requests it itself; its rows are then read as the query
     * selects them, so a source `condition` cannot restrict them and is
     * refused with `featureUnsupported('key-value:relation-selected')`.
     *
     * @internal
     */
    protected planKeyValueLoads(
        query: IQuery,
        relationPaths: string[],
    ) : [SelectionKeyValue | undefined, DrizzleKeyValueLoad[]] {
        const registry = this.keyValues;

        if (!registry) {
            return [undefined, []];
        }

        const loads : DrizzleKeyValueLoad[] = [];
        const entries : SelectionKeyValueLoad[] = [];
        const fields = query.fields.value as IField[];

        const requests = (path: string) => relationPaths.some((item) => item === path || item.startsWith(`${path}.`)) ||
            fields.some((field) => field.operator !== FieldOperator.EXCLUDE &&
                (field.name === path || field.name.startsWith(`${path}.`)));

        for (const selection of selectKeyValueLoads(registry, fields, { relations: query.relations.value })) {
            const { source, scope } = selection;
            const keyField = source.keyField || 'name';
            const path = scope.length > 0 ? `${scope}.${source.relation}` : source.relation;
            const keep = requests(path);

            if (keep && source.condition) {
                throw AdapterError.featureUnsupported('key-value:relation-selected');
            }

            const parts : (Where | boolean)[] = [];

            if (source.condition) {
                parts.push(this.renderer.buildRowCondition(source.condition, path));
            }

            if (selection.names) {
                parts.push({ [keyField]: { in: selection.names } });
            } else if (selection.excluded && selection.excluded.length > 0) {
                parts.push({ [keyField]: { notIn: selection.excluded } });
            }

            const where = parts.filter((part) => part !== true);
            let args : Record<string, any> | true = true;

            if (where.includes(false)) {
                // an empty filter group is stripped, not false: an
                // empty `in` renders `1 = 0` instead.
                args = { where: { [keyField]: { in: [] } } };
            } else if (where.length === 1) {
                args = { where: where[0] };
            } else if (where.length > 1) {
                args = { where: { AND: where } };
            }

            const needed = [keyField, source.valueField || 'value'];

            loads.push({
                selection,
                keep,
                strip: keep ? this.findForcedKeyValueFields(path, needed, fields, relationPaths) : [],
            });
            entries.push({
                scope,
                relation: source.relation,
                args,
                fields: needed,
            });
        }

        return [
            {
                scopeOf: (name) => registry.resolve(name)?.scope,
                loads: entries,
            },
            loads,
        ];
    }

    /**
     * The fields of a source relation the query selects itself that
     * the mount forces into its selection without the query picking
     * them: hydrate strips them from the kept rows again. A relation
     * included without direct picks is selected whole, so nothing is
     * forced.
     *
     * @internal
     */
    protected findForcedKeyValueFields(
        path: string,
        needed: string[],
        fields: IField[],
        relationPaths: string[],
    ) : string[] {
        const prefix = `${path}.`;
        const picks = new Set<string>();

        for (const field of fields) {
            if (field.operator === FieldOperator.EXCLUDE || !field.name.startsWith(prefix)) {
                continue;
            }

            const rest = field.name.substring(prefix.length);

            if (!rest.includes('.')) {
                picks.add(rest);
            }
        }

        if (picks.size === 0 && relationPaths.includes(path)) {
            return [];
        }

        return needed.filter((name) => !picks.has(name));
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
