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

        // a nested mount serves its (root) relation as a whole:
        // another mount answering the relation itself, or serving the
        // same relation, would split one key between two tables.
        for (const table of tables) {
            const { relation } = table.mount;

            if (typeof relation === 'undefined') {
                continue;
            }

            for (const other of tables) {
                if (other === table) {
                    continue;
                }

                if (typeof other.mount.resolve(relation) !== 'undefined') {
                    throw overlap();
                }

                if (other.mount.relation === relation) {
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
     * Resolve a key to the table serving it: an undotted name of a flat
     * mount, or `<relation>.<key>` of a nested one. Which keys a table
     * answers is up to its mount, except that a mount without a
     * relation is never asked for a dotted key, so even an open custom
     * mount cannot capture a relation path.
     */
    resolve(key: string): KeyValueResolved<T> | undefined {
        let found: KeyValueResolved<T> | undefined;
        const dotted = key.includes('.');

        for (const table of this.items) {
            if (dotted && typeof table.mount.relation === 'undefined') {
                continue;
            }

            const stored = table.mount.resolve(key);

            if (typeof stored === 'undefined') {
                continue;
            }

            if (found) {
                throw overlap();
            }

            const { relation } = table.mount;

            found = {
                table,
                key: stored,
                // a nested key is named relative to its relation.
                name: typeof relation === 'undefined' ? key : key.substring(relation.length + 1),
            };
        }

        return found;
    }

    isRelation(name: string): boolean {
        return this.items.some((table) => table.mount.relation === name);
    }

    isRelationKey(key: string): boolean {
        return this.items.some((table) => typeof table.mount.relation !== 'undefined' &&
            typeof table.mount.resolve(key) !== 'undefined');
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
     * The names to load per table, keyed by stored name.
     *
     * A flat table: explicit includes load the served ones among them;
     * without includes every declared name minus the excluded loads
     * (all rows when the mount declares no names, minus the excluded
     * ones at mount time). Keys of a nested table never count as
     * includes of a flat one.
     *
     * A nested table (`mount.relation`): requested keys load those
     * stored names; otherwise an included relation (`relations`) loads
     * every row minus the excluded; neither loads nothing.
     *
     * A table with nothing to load is omitted.
     */
    select(fields: KeyValueSelectField[], relations: string[] = []): KeyValueSelection<T>[] {
        const output: KeyValueSelection<T>[] = [];
        const flatFields = fields.filter((field) => !this.isRelationKey(field.name));

        for (const table of this.items) {
            const selection = typeof table.mount.relation === 'undefined' ?
                this.selectFlat(table, flatFields) :
                this.selectNested(table, fields, relations.includes(table.mount.relation));

            if (selection) {
                output.push(selection);
            }
        }

        return output;
    }

    protected selectFlat(table: T, fields: KeyValueSelectField[]) : KeyValueSelection<T> | undefined {
        const includes = fields.filter((field) => field.operator !== FieldOperator.EXCLUDE);

        if (includes.length > 0) {
            const names = this.resolveNames(table, includes);

            return names.length > 0 ? { table, names } : undefined;
        }

        const excluded = this.resolveNames(table, fields);

        if (!table.mount.names) {
            return excluded.length > 0 ?
                {
                    table,
                    names: undefined,
                    excluded,
                } :
                { table, names: undefined };
        }

        const names = table.mount.names.filter((name) => !excluded.includes(name));

        // every served name excluded: nothing to load, rather than
        // a load without a name restriction.
        return names.length > 0 ? { table, names } : undefined;
    }

    protected selectNested(
        table: T,
        fields: KeyValueSelectField[],
        included: boolean,
    ) : KeyValueSelection<T> | undefined {
        const names = this.resolveNames(
            table,
            fields.filter((field) => field.operator !== FieldOperator.EXCLUDE),
        );

        if (names.length > 0) {
            return { table, names };
        }

        if (!included) {
            return undefined;
        }

        const excluded = this.resolveNames(
            table,
            fields.filter((field) => field.operator === FieldOperator.EXCLUDE),
        );

        return excluded.length > 0 ?
            {
                table,
                names: undefined,
                excluded,
            } :
            { table, names: undefined };
    }

    /**
     * The distinct stored names `table` serves among `fields`.
     */
    protected resolveNames(table: T, fields: KeyValueSelectField[]) : string[] {
        const names : string[] = [];

        for (const field of fields) {
            const stored = table.mount.resolve(field.name);

            if (typeof stored !== 'undefined' && !names.includes(stored)) {
                names.push(stored);
            }
        }

        return names;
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

        const names = selection.names ? new Set(selection.names) : undefined;
        const excluded = selection.excluded ? new Set(selection.excluded) : undefined;

        for (const record of records) {
            // no prototype: a stored name such as `__proto__` stays an
            // own property instead of reaching the prototype setter.
            const values: Record<string, unknown> = Object.create(null);

            // a flat mount mounts a requested name without a row as
            // null; a nested map leaves it absent.
            if (typeof selection.table.mount.relation === 'undefined') {
                for (const name of selection.names || []) {
                    values[name] = null;
                }
            }

            for (const row of byParent.get(normalizeParentId(read.parentOf(record))) || []) {
                const name = read.nameOfRow(row);

                if (names && !names.has(name)) {
                    continue;
                }

                if (excluded && excluded.has(name)) {
                    continue;
                }

                values[name] = selection.table.decode(row);
            }

            selection.table.mount.apply(record, values);
        }
    }
}
