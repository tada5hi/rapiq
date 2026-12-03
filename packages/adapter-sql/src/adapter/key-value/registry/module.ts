/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, FieldOperator } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { KeyValueTableBase } from '../table';
import type {
    IKeyValueTableRegistry,
    KeyValueResolved,
    KeyValueRowReader,
    KeyValueSelectField,
    KeyValueSelection,
} from './types';

/**
 * A driver may hand the same id back as a number on one side and a
 * string on the other (a pg int4 primary key next to an int8 foreign
 * key), so numeric keys are compared in their string form. A binary
 * key (a `binary(16)` uuid read as a Buffer) is a fresh object per row
 * and is compared by its hex form.
 */
function normalizeParentId(value: unknown) : unknown {
    if (typeof value === 'number' || typeof value === 'bigint') {
        return String(value);
    }

    if (value instanceof Uint8Array) {
        let output = '';

        for (const byte of value) {
            output += byte.toString(16).padStart(2, '0');
        }

        return output;
    }

    return value;
}

/**
 * Two tables serving one name, or a table serving a name the entity
 * stores itself, is a server configuration fault, not a client error.
 */
function overlap() : AdapterError {
    return AdapterError.featureUnsupported('key-value:overlap');
}

/**
 * The key-value tables of one adapter: name resolution, load
 * selection and mounting.
 *
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export class KeyValueTableRegistry<T extends KeyValueTableBase = KeyValueTableBase> implements IKeyValueTableRegistry<T> {
    protected items: T[];

    constructor(tables: T[]) {
        // `names` are stored names, local to their table: only a name
        // its own mount also answers as a key is a public key, and
        // only a public key another table answers too collides.
        // Collisions among keys no mount enumerates surface in
        // `resolve`.
        for (const table of tables) {
            for (const name of table.mount.names || []) {
                if (typeof table.mount.resolve(name) === 'undefined') {
                    continue;
                }

                const shared = tables.some((other) => other !== table &&
                    typeof other.mount.resolve(name) !== 'undefined');

                if (shared) {
                    throw overlap();
                }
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
                throw overlap();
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
                throw overlap();
            }
        }
    }

    /**
     * The names to load per table, keyed by stored name. Explicit
     * includes load the served ones among them; without includes every
     * declared name minus the excluded loads (all rows when the mount
     * declares no names, minus the excluded ones at mount time). A
     * table with nothing to load is omitted.
     */
    select(fields: KeyValueSelectField[]): KeyValueSelection<T>[] {
        const includes = fields.filter((field) => field.operator !== FieldOperator.EXCLUDE);
        const exclusions = fields.filter((field) => field.operator === FieldOperator.EXCLUDE);

        const output: KeyValueSelection<T>[] = [];

        for (const table of this.items) {
            if (includes.length > 0) {
                const names : string[] = [];

                for (const field of includes) {
                    const stored = table.mount.resolve(field.name);

                    if (typeof stored !== 'undefined' && !names.includes(stored)) {
                        names.push(stored);
                    }
                }

                if (names.length > 0) {
                    output.push({ table, names });
                }

                continue;
            }

            const excluded = new Set<string>();

            for (const field of exclusions) {
                const stored = table.mount.resolve(field.name);

                if (typeof stored !== 'undefined') {
                    excluded.add(stored);
                }
            }

            if (!table.mount.names) {
                output.push(excluded.size > 0 ?
                    {
                        table,
                        names: undefined,
                        excluded: [...excluded],
                    } :
                    { table, names: undefined });

                continue;
            }

            const names = table.mount.names.filter((name) => !excluded.has(name));

            // every served name excluded: nothing to load, rather than
            // a load without a name restriction.
            if (names.length > 0) {
                output.push({ table, names });
            }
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

                if (selection.excluded && selection.excluded.includes(name)) {
                    continue;
                }

                values[name] = selection.table.decode(row);
            }

            selection.table.mount.apply(record, values);
        }
    }
}
