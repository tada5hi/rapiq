/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { KeyValueSelection, KeyValueTables } from '@rapiq/adapter-sql';
import { readKeyValueParent, stripKeyValueParent } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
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
    tables: KeyValueTables<KeyValueTable>,
    selections: KeyValueSelection<KeyValueTable>[],
    /**
     * Root properties added to the select only for the loads; they are
     * removed from each entity after the merge.
     */
    added: string[],
};

/**
 * Build `hydrate()`: one query per selection over the target entity
 * (`foreignKey IN (ids)`, the `where` equalities, `keyColumn IN (names)`
 * unless every row loads), mounted through the registry. The rows carry
 * the target's selected columns plus `foreignKey`, `keyColumn`,
 * `valueColumn` and the `where` keys, even when declared `select: false`.
 *
 * @internal
 */
export function createKeyValueHydrate(context: KeyValueHydrateContext) : (entities: ObjectLiteral[]) => Promise<void> {
    const selections = [...context.selections];
    const added = [...context.added];

    // parent keys already stripped from an entity, so a repeated
    // hydrate of the same entities still finds their parents.
    const dropped = new WeakMap<ObjectLiteral, ObjectLiteral>();

    const parentOf = (entity: ObjectLiteral, key: string) => readKeyValueParent(entity, key, dropped);

    return async (entities) => {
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
                rows = await loadRows(context.queryBuilder, selection, [...ids]);
            }

            context.tables.mount(entities, selection, rows, {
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

async function loadRows(
    root: SelectQueryBuilder<any>,
    selection: KeyValueSelection<KeyValueTable>,
    ids: unknown[],
) : Promise<ObjectLiteral[]> {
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
        ...Object.keys(table.where || {}),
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

    Object.entries(table.where || {}).forEach(([key, value], index) => {
        // `= null` is never true; a null equality matches through IS NULL.
        if (value === null) {
            queryBuilder.andWhere(`${column(key)} IS NULL`);

            return;
        }

        queryBuilder.andWhere(`${column(key)} = :kv_where_${index}`, { [`kv_where_${index}`]: value });
    });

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
