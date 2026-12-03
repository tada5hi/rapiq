/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { escapeTableName } from '../../helpers';
import type { KeyValueTables } from './module';
import type {
    KeyValueLoad,
    KeyValueLoadContext,
    KeyValueSelection,
    KeyValueTable,
} from './types';

/**
 * Build the plain SQL load of one key-value table selection:
 * `select * from <table> where <fk> in (...) [and <col> = ?]...
 * [and <key> in (...)]`, placeholders numbered from 1.
 */
export function createKeyValueLoad(
    tables: KeyValueTables<KeyValueTable>,
    selection: KeyValueSelection<KeyValueTable>,
    context: KeyValueLoadContext,
) : KeyValueLoad {
    const { table } = selection;
    const parentKey = table.parentKey || 'id';
    const keyColumn = table.keyColumn || 'name';
    const { escapeField } = context;

    return {
        names: selection.names,
        build(parentIds) {
            const name = escapeTableName(table.table, escapeField);

            if (parentIds.length === 0) {
                return { sql: `select * from ${name} where 1 = 0`, params: [] };
            }

            const params : unknown[] = [];
            const bind = (value: unknown) => {
                params.push(value);

                return context.paramPlaceholder(params.length);
            };

            const conditions = [
                `${escapeField(table.foreignKey)} in (${parentIds.map((id) => bind(id)).join(', ')})`,
            ];

            for (const [key, value] of Object.entries(table.where || {})) {
                conditions.push(`${escapeField(key)} = ${bind(value)}`);
            }

            if (selection.names) {
                conditions.push(`${escapeField(keyColumn)} in (${selection.names.map((item) => bind(item)).join(', ')})`);
            }

            return { sql: `select * from ${name} where ${conditions.join(' and ')}`, params };
        },
        merge(records, rows) {
            tables.mount(records, selection, rows, {
                parentOf: (record) => (parentKey in record ?
                    record[parentKey] :
                    context.dropped.get(record)?.[parentKey]),
                parentOfRow: (row) => row[table.foreignKey],
                nameOfRow: (row) => row[keyColumn],
            });

            if (context.dropParentKey) {
                for (const record of records) {
                    if (!(parentKey in record)) {
                        continue;
                    }

                    let dropped = context.dropped.get(record);

                    if (!dropped) {
                        dropped = {};
                        context.dropped.set(record, dropped);
                    }

                    dropped[parentKey] = record[parentKey];
                    delete record[parentKey];
                }
            }
        },
    };
}
