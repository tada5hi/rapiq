/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { IKeyValueTableRegistry, KeyValueSelection } from '@rapiq/adapter-sql';
import {
    FiltersVisitor,
    collectKeyValueConditionFields,
    readKeyValueParent,
    stripKeyValueParent,
} from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
import { FiltersAdapter } from '../filters';
import type { TypeormAdapterHydrateOptions } from '../types';
import { RelationsAdapter } from '../relations';
import { findKeyValueColumnName } from './column';
import type { KeyValueTable } from './types';

/**
 * The adapter's wiring of the key-value loads of one execute().
 *
 * @internal
 */
type KeyValueHydrateContext = {
    /**
     * The bound builder: the loads run on its connection and query
     * runner, so they join the caller's transaction.
     */
    queryBuilder: SelectQueryBuilder<any>,
    registry: IKeyValueTableRegistry<KeyValueTable>,
    selections: KeyValueSelection<KeyValueTable>[],
    /**
     * Root properties added to the select only for the loads; they are
     * removed from each entity after the merge.
     */
    added: string[],
};

/**
 * Build `hydrate()`: one query per selection over the target entity
 * (`foreignKey IN (ids)`, the table `condition`, `keyColumn IN (names)`
 * unless every row loads), mounted through the registry. The rows carry
 * the target's selected columns plus `foreignKey`, `keyColumn`,
 * `valueColumn` and the `condition` fields, even when declared
 * `select: false`.
 *
 * @internal
 */
export function createKeyValueHydrate(context: KeyValueHydrateContext) : (
    entities: ObjectLiteral[],
    options?: TypeormAdapterHydrateOptions,
) => Promise<void> {
    const selections = [...context.selections];
    const added = [...context.added];

    // parent keys already stripped from an entity, so a repeated
    // hydrate of the same entities still finds their parents.
    const dropped = new WeakMap<ObjectLiteral, ObjectLiteral>();

    const parentOf = (entity: ObjectLiteral, key: string) => readKeyValueParent(entity, key, dropped);

    return async (entities, options = {}) => {
        if (entities.length === 0 || selections.length === 0) {
            return;
        }

        for (const selection of selections) {
            const { table } = selection;
            const parentKey = table.parentKey || 'id';
            const keyColumn = table.keyColumn || 'name';

            const ids = new Set<unknown>();

            for (const entity of entities) {
                const id = parentOf(entity, parentKey);

                if (id !== null && typeof id !== 'undefined') {
                    ids.add(id);
                }
            }

            let rows : ObjectLiteral[] = [];

            if (ids.size > 0) {
                rows = await loadRows(context, selection, [...ids]);
            }

            if (!selection.names && options.validate && rows.length > 0) {
                rows = await gateRows(selection, rows, keyColumn, options.validate);
            }

            context.registry.mount(entities, selection, rows, {
                parentOf: (entity) => parentOf(entity, parentKey),
                parentOfRow: (row) => row[table.foreignKey],
                nameOfRow: (row) => row[keyColumn],
            });
        }

        for (const key of added) {
            for (const entity of entities) {
                stripKeyValueParent(entity, key, dropped);
            }
        }
    };
}

/**
 * Keep the rows of a whole-table read whose name `validate` keeps
 * (listed, or answered exactly `true` in a verdict record).
 * The names are handed over as query keys: `<relation>.<name>` for a
 * nested mount, so the function can share its rules with the
 * parse-time field hooks.
 */
async function gateRows(
    selection: KeyValueSelection<KeyValueTable>,
    rows: ObjectLiteral[],
    keyColumn: string,
    validate: NonNullable<TypeormAdapterHydrateOptions['validate']>,
) : Promise<ObjectLiteral[]> {
    const { relation } = selection.table.mount;
    const toKey = (name: string) => (typeof relation === 'undefined' ? name : `${relation}.${name}`);

    const names = new Set<string>();

    for (const row of rows) {
        const name = row[keyColumn];

        if (typeof name === 'string') {
            names.add(toKey(name));
        }
    }

    const verdict = await validate([...names]);
    const kept = new Set(Array.isArray(verdict) ?
        verdict :
        // only an exact `true` keeps a key: a condition verdict cannot
        // apply to loaded rows.
        Object.keys(verdict).filter((key) => verdict[key] === true));

    return rows.filter((row) => typeof row[keyColumn] === 'string' &&
        kept.has(toKey(row[keyColumn])));
}

async function loadRows(
    context: KeyValueHydrateContext,
    selection: KeyValueSelection<KeyValueTable>,
    ids: unknown[],
) : Promise<ObjectLiteral[]> {
    const root = context.queryBuilder;
    const { table } = selection;

    if (typeof table.target === 'undefined') {
        throw AdapterError.featureUnsupported('fields:key-value-target');
    }

    const metadata = root.connection.getMetadata(table.target);
    const alias = 'kv';

    const queryBuilder = root.createQueryBuilder()
        .select(alias)
        .from(metadata.target, alias);

    // the alias selection skips `select: false` columns; the columns
    // the loads correlate, name and decode by are selected explicitly
    // (only the hidden ones: the alias already renders the others).
    const required = new Set([
        table.foreignKey,
        table.keyColumn || 'name',
        table.valueColumn || 'value',
        ...collectKeyValueConditionFields(table.condition),
    ]);

    for (const property of required) {
        const found = metadata.findColumnWithPropertyPath(property);

        if (found && !found.isSelect) {
            queryBuilder.addSelect(`${alias}.${property}`);
        }
    }

    // a soft-deleted row counts as absent, as it does for the filters,
    // unless the bound builder reads deleted rows.
    if (root.expressionMap.withDeleted) {
        queryBuilder.withDeleted();
    }

    const column = (property: string) => `${queryBuilder.escape(alias)}.${queryBuilder.escape(findKeyValueColumnName(metadata, property))}`;

    queryBuilder.where(`${column(table.foreignKey)} IN (:...kv_ids)`, { kv_ids: ids });

    if (table.condition) {
        // the same plan rules as the filter `exists`, with fields
        // resolved against the target; server-authored, so compared
        // case-sensitively like there.
        const filters = new FiltersAdapter(queryBuilder, new RelationsAdapter(queryBuilder));
        const scope = filters.createKeyValueScope(table, alias);

        new FiltersVisitor(scope, { caseSensitive: true })
            .visitFilters(table.condition);

        scope.execute();
    }

    if (selection.names) {
        queryBuilder.andWhere(`${column(table.keyColumn || 'name')} IN (:...kv_names)`, { kv_names: selection.names });
    }

    // a mount without names reads every row but the excluded; the
    // mount skips them again as a second guard.
    if (!selection.names && selection.excluded && selection.excluded.length > 0) {
        queryBuilder.andWhere(`${column(table.keyColumn || 'name')} NOT IN (:...kv_excluded)`, { kv_excluded: selection.excluded });
    }

    return queryBuilder.getMany();
}
