/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { escapeTableName } from '../../../helpers';
import { gateKeyValueSelection } from './gate';
import { readKeyValueParent, stripKeyValueParent } from './parent';
import type { IKeyValueTableRegistry, KeyValueSelection } from '../registry';
import type { KeyValueTable } from '../table';
import type { KeyValueLoad, KeyValueLoadContext } from './types';

/**
 * Build the plain SQL load of one key-value table selection:
 * `select * from <table> where <fk> in (...) [and <condition>]
 * [and <key> in (...) | and <key> not in (...)]`, placeholders numbered from 1.
 */
export function createKeyValueLoad(
    registry: IKeyValueTableRegistry<KeyValueTable>,
    selection: KeyValueSelection<KeyValueTable>,
    context: KeyValueLoadContext,
) : KeyValueLoad {
    const { table } = selection;
    const parentKey = table.parentKey || 'id';
    const keyColumn = table.keyColumn || 'name';
    const { escapeField, parents } = context;
    let merged = false;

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

            if (table.condition) {
                const [sql, values] = context.renderCondition(table, table.condition, params.length);

                if (sql) {
                    conditions.push(sql);
                    params.push(...values);
                }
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
            const finish = (gated: KeyValueSelection<KeyValueTable>) => {
                registry.mount(records, gated, rows, {
                    parentOf: (record) => readKeyValueParent(record, parentKey, parents.dropped),
                    parentOfRow: (row) => row[table.foreignKey],
                    nameOfRow: (row) => row[keyColumn],
                });

                if (!merged) {
                    merged = true;
                    parents.pending--;
                }

                // a caller builds the next load from the records' parent
                // keys, so only the last merge drops the appended ones.
                if (parents.pending > 0) {
                    return;
                }

                for (const key of parents.appended) {
                    for (const record of records) {
                        stripKeyValueParent(record, key, parents.dropped);
                    }
                }
            };

            // a whole-map read runs the loaded names through the
            // relation's key gate before anything is mounted.
            const gated = gateKeyValueSelection(selection, rows, (row) => row[keyColumn]);

            if (gated instanceof Promise) {
                return gated.then(finish);
            }

            return finish(gated);
        },
    };
}
