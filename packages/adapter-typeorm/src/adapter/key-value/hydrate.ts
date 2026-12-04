/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, collectConditionFields } from '@rapiq/core';
import type { IKeyValueSourceRegistry, KeyValueSelection, ObjectLiteral } from '@rapiq/core';
import type { KeyValueAppendedKey, KeyValueLoader } from '@rapiq/adapter-sql';
import { createKeyValueLoaders } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
import { FiltersAdapter } from '../filters';
import { RelationsAdapter } from '../relations';
import type { TypeormKeyValueSource } from './types';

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
    registry: IKeyValueSourceRegistry<TypeormKeyValueSource>,
    selections: KeyValueSelection<TypeormKeyValueSource>[],
    /**
     * Parent keys added to the select only for the loads, each with the
     * scope (`''` for the root, else a relation path) whose entities
     * carry it; they are removed from those entities after the last
     * merge.
     */
    added: KeyValueAppendedKey[],
};

/**
 * Build `hydrate()`: the adapter-sql loaders, run one after the other,
 * each as a query over the target entity (`foreignKey IN (ids)`) with
 * the ids of the entities its scope reaches from the root entities
 * (the root, or every entity of a joined relation path). The
 * loader decides the rows (the table `condition`, the names) and gates
 * and mounts them; this side owns the TypeORM statement. The rows carry the
 * target's selected columns plus `foreignKey`, `keyColumn`,
 * `valueColumn` and the `condition` fields, even when declared
 * `select: false`.
 *
 * @internal
 */
export function createKeyValueHydrate(context: KeyValueHydrateContext) : (
    entities: ObjectLiteral[],
) => Promise<void> {
    const loaders = createKeyValueLoaders(
        context.registry,
        context.selections,
        context.added,
    );
    // read at execute(), like the filters' soft-delete clause: a later
    // withDeleted() call must not make the loads disagree with them.
    const { withDeleted } = context.queryBuilder.expressionMap;

    return async (entities) => {
        if (entities.length === 0) {
            return;
        }

        for (const loader of loaders) {
            const ids = loader.parentIds(entities);
            const rows = ids.length > 0 ?
                await loadRows(context.queryBuilder, loader, ids, withDeleted) :
                [];

            await loader.merge(entities, rows);
        }
    };
}

async function loadRows(
    root: SelectQueryBuilder<any>,
    loader: KeyValueLoader<TypeormKeyValueSource>,
    ids: unknown[],
    withDeleted: boolean,
) : Promise<ObjectLiteral[]> {
    const { source: table } = loader.selection;

    if (typeof table.target === 'undefined') {
        throw AdapterError.featureUnsupported('fields:key-value-target');
    }

    const metadata = root.connection.getMetadata(table.target);
    const alias = 'kv';

    // getMany() applies the target's single-table-inheritance
    // discriminator itself.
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
        ...collectConditionFields(table.condition),
    ]);

    for (const property of required) {
        const found = metadata.findColumnWithPropertyPath(property);

        if (found && !found.isSelect) {
            queryBuilder.addSelect(`${alias}.${property}`);
        }
    }

    // a soft-deleted row counts as absent, as it does for the filters,
    // unless the bound builder read deleted rows at execute().
    if (withDeleted) {
        queryBuilder.withDeleted();
    }

    // fields are properties of the target, rendered as its columns.
    const scope = new FiltersAdapter(queryBuilder, new RelationsAdapter(queryBuilder))
        .createKeyValueTableAdapter(table, alias);

    // an array parameter stays bound on every driver; sqlite inlines a
    // single numeric one.
    queryBuilder.where(`${scope.buildField(table.foreignKey)} IN (:...kv_ids)`, { kv_ids: ids });

    loader.where(scope);
    scope.execute();

    return queryBuilder.getMany();
}
