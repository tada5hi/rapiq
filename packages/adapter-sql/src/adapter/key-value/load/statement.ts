/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { escapeTableName } from '../../../helpers';
import type { IFiltersAdapter } from '../../filters';
import type { SqlKeyValueSource } from '../table';
import type { KeyValueLoader, KeyValueStatement } from './types';

/**
 * The plain SQL statement around one loader:
 * `select * from <table> where <fk> in (...) [and <loader.where>]`,
 * placeholders numbered from 1 by the scope `createScope` returns for
 * the table.
 *
 * @internal
 */
export function createKeyValueLoad(
    loader: KeyValueLoader<SqlKeyValueSource>,
    context: {
        escapeField: (input: string) => string,
        createScope: (table: SqlKeyValueSource) => IFiltersAdapter,
    },
) : KeyValueStatement {
    const { source: table } = loader.selection;

    return {
        scope: loader.scope,
        names: loader.selection.names,
        parentIds: (records) => loader.parentIds(records),
        build(parentIds) {
            const name = escapeTableName(table.table, context.escapeField);

            if (parentIds.length === 0) {
                return { sql: `select * from ${name} where 1 = 0`, params: [] };
            }

            const scope = context.createScope(table);

            scope.whereRaw(
                `${scope.buildField(table.foreignKey)} in (${scope.buildParamsPlaceholders(parentIds).join(', ')})`,
                ...parentIds,
            );

            loader.where(scope);

            const [where, params] = scope.getQueryAndParameters();

            return { sql: `select * from ${name} where ${where}`, params };
        },
        merge: (records, rows) => loader.merge(records, rows),
    };
}
