/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { escapeTableName } from '../../helpers';
import type { KeyValueTables } from './module';
import { readKeyValueParent, stripKeyValueParent } from './parent';
import type {
    KeyValueLoad,
    KeyValueLoadContext,
    KeyValueSelection,
    KeyValueTable,
} from './types';

/**
 * Build the plain SQL load of one key-value table selection:
 * `select * from <table> where <fk> in (...) [and <col> = ?]...
 * [and <key> in (...) | and <key> not in (...)]`, placeholders numbered from 1.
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

            // a mount without names reads every row but the excluded;
            // the mount skips them again as a second guard.
            if (!selection.names && selection.excluded && selection.excluded.length > 0) {
                conditions.push(`${escapeField(keyColumn)} not in (${selection.excluded.map((item) => bind(item)).join(', ')})`);
            }

            return { sql: `select * from ${name} where ${conditions.join(' and ')}`, params };
        },
        merge(records, rows) {
            tables.mount(records, selection, rows, {
                parentOf: (record) => readKeyValueParent(record, parentKey, context.dropped),
                parentOfRow: (row) => row[table.foreignKey],
                nameOfRow: (row) => row[keyColumn],
            });

            if (context.dropParentKey) {
                for (const record of records) {
                    stripKeyValueParent(record, parentKey, context.dropped);
                }
            }
        },
    };
}
