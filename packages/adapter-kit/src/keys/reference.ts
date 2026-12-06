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
 * Whether `key` names a property of the records of a load: a plain name,
 * or one the adapter selects and strips (`selectsPath`): a dotted path
 * (an embedded column on typeorm) or a name with an escaped dot (`a\.b`,
 * the one property `a.b`, which a backend selecting a column by its name
 * cannot select), any of them on memory.
 */
function isLoadKey(key: string, selectsPath: (key: string) => boolean) : boolean {
    const segments = toIssuePath(key);

    if (segments.length === 1 && segments[0] === key) {
        return true;
    }

    return segments.length > 0 && selectsPath(key);
}

/**
 * Refuse a load an adapter cannot run, when it is planned: one reading
 * rows (`reads`: it has a fetch or a statement) without a reference
 * column to read them for (`featureUnsupported('key-load:reference')`: it
 * would never read), and one whose reference or required column is no
 * property of the records of its scope (`key-load:reference`,
 * `key-load:requires`): a dotted path or a name with an escaped dot is
 * one only when `selectsPath` says the adapter selects and strips it (an
 * embedded column, say); by default none is, since a backend selects a
 * column of the records by its plain name only, never a column of a
 * relation.
 */
export function assertKeyLoad(
    load: KeyLoad,
    reads: boolean,
    selectsPath: (key: string) => boolean = () => false,
) : void {
    const reference = toReferenceKeys(load.reference);

    if (reads && reference.length === 0) {
        throw AdapterError.featureUnsupported(
            'key-load:reference',
            `A load of the scope "${load.scope}" reads rows but names no reference to read them for.`,
        );
    }

    for (const key of reference) {
        if (!isLoadKey(key, selectsPath)) {
            throw AdapterError.featureUnsupported(
                'key-load:reference',
                `A load of the scope "${load.scope}" references "${key}", which is no property of its records.`,
            );
        }
    }

    for (const key of load.requires || []) {
        if (!isLoadKey(key, selectsPath)) {
            throw AdapterError.featureUnsupported(
                'key-load:requires',
                `A load of the scope "${load.scope}" requires "${key}", which is no property of its records.`,
            );
        }
    }
}

/**
 * The bytes of a binary value as hex.
 */
function toHex(value: Uint8Array) : string {
    let output = '';

    for (const byte of value) {
        output += byte.toString(16).padStart(2, '0');
    }

    return output;
}

/**
 * A driver may hand the same id back as a number on one side and a
 * string on the other (a pg int4 primary key next to an int8
 * reference), so numeric keys are compared in their string form. A
 * binary key (a `binary(16)` uuid read as a Buffer) is a fresh object
 * per row and is compared by its hex form. The rows of a key-value
 * source are grouped by, and records matched on, this form of their
 * reference.
 */
export function normalizeReference(value: unknown) : unknown {
    if (typeof value === 'number' || typeof value === 'bigint') {
        return String(value);
    }

    if (value instanceof Uint8Array) {
        return toHex(value);
    }

    return value;
}

/**
 * The form the reference column `key` of a record is compared in by a
 * {@link ReferenceIndex}, tagged by type: values of different types are
 * different references (`1` and `'1'`, `1n` and `1`, a date and its ISO
 * string, a binary and its hex string), equal dates, binaries and
 * bigints one. A value of any other type (an object or an array: a
 * relation, a JSON value) cannot be a reference and is refused
 * (`featureUnsupported('key-load:reference')`).
 */
function encodeReference(key: string, value: unknown) : string {
    switch (typeof value) {
        case 'string':
            return `s${value}`;
        case 'number':
            return `n${String(value)}`;
        case 'bigint':
            return `i${String(value)}`;
        case 'boolean':
            return `b${String(value)}`;
        default:
            break;
    }

    if (value instanceof Date) {
        return `d${String(value.getTime())}`;
    }

    if (value instanceof Uint8Array) {
        return `x${toHex(value)}`;
    }

    throw AdapterError.featureUnsupported(
        'key-load:reference',
        `The reference column "${key}" holds a value that cannot be a reference: ` +
        'a string, a number, a bigint, a boolean, a date or a binary value.',
    );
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
 * one column its distinct values, for several one object per distinct
 * combination of their values (`{ lat, lon }`). Both compare a value by
 * its type and value alike (`1` and `'1'` are two references, two equal
 * dates one, the first met), and refuse a value that cannot be a
 * reference, an object say (`featureUnsupported('key-load:reference')`).
 * `collect()` remembers the reference it
 * answered for each record, and `of(record)` answers it, so a `Map`
 * keyed by the references a read received finds the value of a record
 * by identity, also when the references of another page were collected
 * between that read and the mount. `read` reads a column of a record by
 * its path (a stripped one included); by default its own value at the
 * path (`identity.id` a property of the embedded `identity`, `a\.b` the
 * one property `a.b`).
 */
export class ReferenceIndex {
    readonly keys: string[];

    protected read: (record: ObjectLiteral, key: string) => unknown;

    /**
     * The reference each record answers, as `collect()` (or `of()`, for a
     * record no read collected) found it.
     *
     * @internal
     */
    protected recorded: WeakMap<ObjectLiteral, unknown>;

    constructor(
        reference: string | string[] | undefined,
        read: (record: ObjectLiteral, key: string) => unknown = readKey,
    ) {
        this.keys = toReferenceKeys(reference);
        this.read = read;
        this.recorded = new WeakMap();
    }

    /**
     * The distinct references of `records` in the order first met, null
     * and undefined skipped (for several columns: a combination holding
     * one); none without a reference. Each record answers its reference
     * through `of()` from now on.
     */
    collect(records: ObjectLiteral[]) : unknown[] {
        const canonical = new Map<string, unknown>();
        const output = new Set<unknown>();

        for (const record of records) {
            const reference = this.compute(record, canonical);

            this.recorded.set(record, reference);

            if (reference !== null && typeof reference !== 'undefined') {
                output.add(reference);
            }
        }

        return [...output];
    }

    /**
     * The reference of `record`: the one `collect()` answered for it last,
     * else the value of its one column (as read, null included), or the
     * object of the combination of its values (undefined when one of
     * them is null or undefined); undefined without a reference.
     */
    of(record: ObjectLiteral) : unknown {
        if (this.recorded.has(record)) {
            return this.recorded.get(record);
        }

        const reference = this.compute(record, new Map());

        this.recorded.set(record, reference);

        return reference;
    }

    /**
     * The reference of `record`: the first value met of those equal to
     * its own (`canonical`, by their compared form), or of a combination
     * of several columns the one object of it.
     *
     * @internal
     */
    protected compute(record: ObjectLiteral, canonical: Map<string, unknown>) : unknown {
        if (this.keys.length === 0) {
            return undefined;
        }

        const values = this.keys.map((key) => this.read(record, key));
        let id : string;

        if (this.keys.length === 1) {
            const [value] = values;

            if (value === null || typeof value === 'undefined') {
                return value;
            }

            id = encodeReference(this.keys[0]!, value);
        } else {
            const incomplete = values.some((value) => value === null || typeof value === 'undefined');

            if (incomplete) {
                return undefined;
            }

            id = JSON.stringify(values.map((value, index) => encodeReference(this.keys[index]!, value)));
        }

        if (!canonical.has(id)) {
            // own properties, a column named `__proto__` included.
            canonical.set(id, this.keys.length === 1 ?
                values[0] :
                Object.fromEntries(this.keys.map((key, index) => [key, values[index]])));
        }

        return canonical.get(id);
    }
}
