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

/**
 * A driver may hand the same id back as a number on one side and a
 * string on the other (a pg int4 primary key next to an int8 foreign
 * key), so numeric keys are compared in their string form.
 */
function normalizeParentId(value: unknown) : unknown {
    if (typeof value === 'number' || typeof value === 'bigint') {
        return String(value);
    }

    return value;
}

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

    /**
     * The names to load per table, keyed by stored name. Explicit
     * includes load the served ones among them; without includes every
     * declared name minus the excluded loads (all rows when the mount
     * declares no names). A table with nothing to load is omitted.
     */
    select(fields: KeyValueSelectField[]): KeyValueSelection<T>[] {
        const includes = fields.filter((field) => field.operator !== FieldOperator.EXCLUDE);
        const excludes = new Set<string>();

        for (const field of fields) {
            if (field.operator !== FieldOperator.EXCLUDE) {
                continue;
            }

            for (const table of this.items) {
                const stored = table.mount.resolve(field.name);

                if (typeof stored !== 'undefined') {
                    excludes.add(stored);
                }
            }
        }

        const output: KeyValueSelection<T>[] = [];

        for (const table of this.items) {
            let names : string[] | undefined;

            if (includes.length > 0) {
                names = [];

                for (const field of includes) {
                    const stored = table.mount.resolve(field.name);

                    if (typeof stored !== 'undefined' && !names.includes(stored)) {
                        names.push(stored);
                    }
                }
            } else if (table.mount.names) {
                names = table.mount.names.filter((name) => !excludes.has(name));
            }

            // every served name excluded: nothing to load, rather than
            // a load without a name restriction.
            if (names && names.length === 0) {
                continue;
            }

            output.push({ table, names });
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
            const parent = normalizeParentId(read.parentOfRow(row));
            const list = byParent.get(parent);

            if (list) {
                list.push(row);
            } else {
                byParent.set(parent, [row]);
            }
        }

        for (const record of records) {
            // no prototype: a stored name such as `__proto__` stays an
            // own property instead of reaching the prototype setter.
            const values: Record<string, unknown> = Object.create(null);

            for (const name of selection.names || []) {
                values[name] = null;
            }

            for (const row of byParent.get(normalizeParentId(read.parentOf(record))) || []) {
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
