/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    isObject,
    isPropertySet,
    toIssuePath,
} from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { KeyLoad } from './types';

/**
 * The own value of `key` on `record`: an inherited member (`toString`,
 * `constructor`) is no value of the record.
 */
function readOwnValue(record: ObjectLiteral, key: string) : unknown {
    return isPropertySet(record, key) ? record[key] : undefined;
}

/**
 * The objects along the path `key` names below `record`, `record` first,
 * and the name of the property the last one holds: a key of an embedded
 * is a dotted path (`identity.id`, a primary key typeorm hydrates as a
 * nested object). Undefined when an object of the path is missing.
 */
function walkKey(record: ObjectLiteral, key: string) : { holders: ObjectLiteral[], name: string } | undefined {
    const segments = toIssuePath(key);
    const holders = [record];

    for (const segment of segments.slice(0, -1)) {
        const next = readOwnValue(holders[holders.length - 1]!, segment);

        if (!isObject(next)) {
            return undefined;
        }

        holders.push(next);
    }

    return { holders, name: segments[segments.length - 1]! };
}

/**
 * The own value at the path `key` below `record`.
 */
function readKey(record: ObjectLiteral, key: string) : unknown {
    const path = walkKey(record, key);

    return path ? readOwnValue(path.holders[path.holders.length - 1]!, path.name) : undefined;
}

/**
 * The value of `key` on `record`, a key a load reads (a reference
 * column): the own value, or the one an earlier strip moved into
 * `dropped`. A key holding `undefined` counts as absent, since an
 * entity class declares every property as a field and a property the
 * read omits stays an own property holding `undefined`.
 */
export function readLoadKey(
    record: ObjectLiteral,
    key: string | undefined,
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
) : unknown {
    if (typeof key === 'undefined') {
        return undefined;
    }

    const value = readKey(record, key);

    if (typeof value !== 'undefined') {
        return value;
    }

    const values = dropped.get(record);

    return values ? readOwnValue(values, key) : undefined;
}

/**
 * Remove a key the adapter selected only for a load (a reference, a
 * required column, a relation of rows, a primary key) from `record`,
 * keeping its value in `dropped` for a later load of the same record.
 * A key of an embedded (`identity.id`) is removed from the embedded, and
 * an embedded left holding no value goes with it.
 */
export function stripKey(
    record: ObjectLiteral,
    key: string,
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
) : void {
    const path = walkKey(record, key);

    if (!path) {
        return;
    }

    const { holders, name } = path;
    const value = readOwnValue(holders[holders.length - 1]!, name);

    if (typeof value === 'undefined') {
        return;
    }

    let values = dropped.get(record);

    if (!values) {
        values = {};
        dropped.set(record, values);
    }

    values[key] = value;
    delete holders[holders.length - 1]![name];

    const segments = toIssuePath(key);

    for (let i = holders.length - 1; i > 0; i--) {
        const holding = Object.values(holders[i]!).some((item) => typeof item !== 'undefined');

        if (holding) {
            break;
        }

        delete holders[i - 1]![segments[i - 1]!];
    }
}

/**
 * Put a key an earlier strip removed back onto `record` (an embedded it
 * removed as well), so a later load reads it off the record again (a
 * column its mount requires).
 */
export function restoreKey(
    record: ObjectLiteral,
    key: string,
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
) : void {
    const values = dropped.get(record);

    if (!values || !isPropertySet(values, key) || typeof readKey(record, key) !== 'undefined') {
        return;
    }

    const segments = toIssuePath(key);
    let holder = record;

    for (const segment of segments.slice(0, -1)) {
        let next = readOwnValue(holder, segment);

        if (!isObject(next)) {
            next = {};
            holder[segment] = next;
        }

        holder = next as ObjectLiteral;
    }

    holder[segments[segments.length - 1]!] = values[key];
}

/**
 * Refuse a load an adapter cannot run, when it is planned: one reading
 * rows (`reads`: it has a fetch or a statement) without a reference
 * column to read them for (`featureUnsupported('key-load:reference')`: it
 * would never read), and one requiring a column that is no property
 * of the records of its scope, a dotted path say
 * (`featureUnsupported('key-load:requires')`: a backend selects and
 * strips a property of the records only).
 */
export function assertKeyLoad(load: KeyLoad, reads: boolean) : void {
    if (reads && toReferenceKeys(load.reference).length === 0) {
        throw AdapterError.featureUnsupported(
            'key-load:reference',
            `A load of the scope "${load.scope}" reads rows but names no reference to read them for.`,
        );
    }

    for (const key of load.requires || []) {
        if (toIssuePath(key).length !== 1) {
            throw AdapterError.featureUnsupported(
                'key-load:requires',
                `A load of the scope "${load.scope}" requires "${key}", which is no property of its records.`,
            );
        }
    }
}

/**
 * A driver may hand the same id back as a number on one side and a
 * string on the other (a pg int4 primary key next to an int8
 * reference), so numeric keys are compared in their string form. A
 * binary key (a `binary(16)` uuid read as a Buffer) is a fresh object
 * per row and is compared by its hex form. Rows are grouped by, and
 * records matched on, this form of their reference.
 */
export function normalizeReference(value: unknown) : unknown {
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
 * The columns `reference` names (`KeyLoad.reference`): one, several or
 * none.
 */
export function toReferenceKeys(reference: string | string[] | undefined) : string[] {
    if (typeof reference === 'undefined') {
        return [];
    }

    return typeof reference === 'string' ? [reference] : [...reference];
}

/**
 * The columns of the records of its scope a load reads: its reference
 * columns, then the columns it requires, each once. A read whose
 * fieldset narrows the scope selects those it lacks and drops them again
 * after the loads.
 */
export function collectLoadKeys(load: KeyLoad) : string[] {
    const output = toReferenceKeys(load.reference);

    for (const key of load.requires || []) {
        if (!output.includes(key)) {
            output.push(key);
        }
    }

    return output;
}

/**
 * The references of the records of one load (`KeyLoad.reference`): for
 * one column its values, for several one object per distinct
 * combination of their values (`{ lat, lon }`), compared by
 * {@link normalizeReference} so a driver handing an id back as a string
 * meets the same object. `of(record)` answers a record the very object
 * `collect()` answered for its combination, so a `Map` keyed by the
 * references a read received finds the value of a record by identity.
 * `read` reads a column of a record (a stripped one included).
 */
export class ReferenceIndex {
    readonly keys: string[];

    protected read: (record: ObjectLiteral, key: string) => unknown;

    protected combinations: Map<string, ObjectLiteral>;

    constructor(
        reference: string | string[] | undefined,
        read: (record: ObjectLiteral, key: string) => unknown,
    ) {
        this.keys = toReferenceKeys(reference);
        this.read = read;
        this.combinations = new Map();
    }

    /**
     * The distinct references of `records` in the order first met, null
     * and undefined skipped (for several columns: a combination holding
     * one); none without a reference. Starts the index anew, so the
     * objects stay the ones `of()` answers until the next call.
     */
    collect(records: ObjectLiteral[]) : unknown[] {
        this.combinations = new Map();

        const output = new Set<unknown>();

        for (const record of records) {
            const reference = this.of(record);

            if (reference !== null && typeof reference !== 'undefined') {
                output.add(reference);
            }
        }

        return [...output];
    }

    /**
     * The reference of `record`: the value of its one column (as read,
     * null included), or the object of the combination of its values
     * (undefined when one of them is null or undefined); undefined
     * without a reference.
     */
    of(record: ObjectLiteral) : unknown {
        if (this.keys.length === 0) {
            return undefined;
        }

        if (this.keys.length === 1) {
            return this.read(record, this.keys[0]!);
        }

        const values = this.keys.map((key) => this.read(record, key));
        const incomplete = values.some((value) => value === null || typeof value === 'undefined');

        if (incomplete) {
            return undefined;
        }

        const id = JSON.stringify(values.map((value) => normalizeReference(value)));
        let reference = this.combinations.get(id);

        if (!reference) {
            // own properties, a column named `__proto__` included.
            reference = Object.fromEntries(this.keys.map((key, index) => [key, values[index]]));
            this.combinations.set(id, reference);
        }

        return reference;
    }
}
