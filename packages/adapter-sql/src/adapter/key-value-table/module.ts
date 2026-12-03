/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, FieldOperator } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type {
    KeyValueResolved,
    KeyValueRowReader,
    KeyValueSelectField,
    KeyValueSelection,
    KeyValueTableBase,
} from './types';

export class KeyValueTables<T extends KeyValueTableBase = KeyValueTableBase> {
    protected items: T[];

    constructor(tables: T[]) {
        const seen = new Set<string>();

        for (const table of tables) {
            for (const name of table.mount.names || []) {
                if (seen.has(name)) {
                    throw AdapterError.keyNotAllowed(name);
                }

                seen.add(name);
            }
        }

        this.items = [...tables];
    }

    get size(): number {
        return this.items.length;
    }

    /**
     * Resolve an undotted key to the table serving it.
     */
    resolve(key: string): KeyValueResolved<T> | undefined {
        if (key.includes('.')) {
            return undefined;
        }

        let found: KeyValueResolved<T> | undefined;

        for (const table of this.items) {
            const stored = table.mount.resolve(key);

            if (typeof stored === 'undefined') {
                continue;
            }

            if (found) {
                throw AdapterError.keyNotAllowed(key);
            }

            found = {
                table, 
                key: stored, 
                name: key, 
            };
        }

        return found;
    }

    /**
     * Refuse keys the entity itself stores when a table also serves them.
     */
    assertNoOverlap(keys: string[]): void {
        for (const key of keys) {
            if (this.resolve(key)) {
                throw AdapterError.keyNotAllowed(key);
            }
        }
    }

    select(fields: KeyValueSelectField[]): KeyValueSelection<T>[] {
        const includes = fields.filter((field) => field.operator !== FieldOperator.EXCLUDE);
        const excludes = new Set(
            fields
                .filter((field) => field.operator === FieldOperator.EXCLUDE)
                .map((field) => field.name),
        );

        const output: KeyValueSelection<T>[] = [];

        for (const table of this.items) {
            if (includes.length > 0) {
                const names = includes
                    .map((field) => field.name)
                    .filter((name) => typeof table.mount.resolve(name) !== 'undefined');

                if (names.length > 0) {
                    output.push({ table, names });
                }

                continue;
            }

            output.push({
                table,
                names: table.mount.names ?
                    table.mount.names.filter((name) => !excludes.has(name)) :
                    undefined,
            });
        }

        return output;
    }

    mount(
        records: ObjectLiteral[],
        selection: KeyValueSelection<T>,
        rows: ObjectLiteral[],
        read: KeyValueRowReader,
    ): void {
        const byParent = new Map<unknown, ObjectLiteral[]>();

        for (const row of rows) {
            const parent = read.parentOfRow(row);
            const list = byParent.get(parent);

            if (list) {
                list.push(row);
            } else {
                byParent.set(parent, [row]);
            }
        }

        for (const record of records) {
            const values: Record<string, unknown> = {};

            for (const name of selection.names || []) {
                values[name] = null;
            }

            for (const row of byParent.get(read.parentOf(record)) || []) {
                const name = read.nameOfRow(row);

                if (selection.names && !selection.names.includes(name)) {
                    continue;
                }

                values[name] = selection.table.decode(row);
            }

            selection.table.mount.apply(record, values);
        }
    }
}
