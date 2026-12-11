/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject, isPropertySet, toDate } from '@rapiq/core';
import { isEqual } from 'smob';

/**
 * SQL knows a single absent value; unify undefined and null to null
 * so every downstream test only reasons about null.
 */
export function normalizeValue(input: unknown) : unknown {
    return input === undefined ? null : input;
}

/**
 * Read the operand of a date comparison as the instant it denotes.
 *
 * A `Date` never crosses the wire, so a record value that *is* a Date
 * meeting a *string* operand identifies that operand as a serialized
 * date and nothing else — which is the one thing this backend knows
 * that the serializing adapters have to ask their metadata for. The
 * reverse pair (a `Date` operand, which a `date` field type casts to,
 * meeting an ISO string the record holds) aligns alike. Only these
 * asymmetric pairs coerce: two strings stay strings (a varchar
 * column may well hold ISO text), and a number stays incomparable
 * against a date (unlike the adapters which are *told* the field is
 * temporal, this one only infers it from the value, so an epoch number
 * would be a guess). A string denoting no instant is left alone and
 * falls through to the usual incomparable/unequal verdict.
 */
function alignDates(a: unknown, b: unknown) : [unknown, unknown] {
    if (a instanceof Date) {
        return typeof b === 'string' ? [a, toDate(b) ?? b] : [a, b];
    }

    if (b instanceof Date && typeof a === 'string') {
        return [toDate(a) ?? a, b];
    }

    return [a, b];
}

const INTEGER_TEXT = /^[-+]?\d+$/;

function toBigInt(input: unknown) : bigint | undefined {
    // an integer-valued number is read by its exact value, also past
    // 2^53 (`1e20` is 100000000000000000000n).
    // eslint-disable-next-line unicorn/prefer-number-is-safe-integer
    if (typeof input === 'number' && Number.isInteger(input)) {
        return BigInt(input);
    }

    if (typeof input === 'string' && INTEGER_TEXT.test(input)) {
        return BigInt(input);
    }

    return undefined;
}

/**
 * Read the other side of a `BigInt` as one. A `BigInt` only reaches
 * the AST through a `bigint` field type, so it identifies the field as
 * a 64-bit integer column, which a driver hydrates as a string (or a
 * number): integer text and an integer-valued number are read as the
 * `BigInt` they spell exactly. A number with a fraction stays a number,
 * compared with the `BigInt` by exact value (never equal to it, see
 * {@link compareBigIntNumber}); anything else is left alone and stays
 * unequal and incomparable.
 */
function alignBigInts(a: unknown, b: unknown) : [unknown, unknown] {
    if (typeof a === 'bigint' && typeof b !== 'bigint') {
        return [a, toBigInt(b) ?? b];
    }

    if (typeof b === 'bigint' && typeof a !== 'bigint') {
        return [toBigInt(a) ?? a, b];
    }

    return [a, b];
}

/**
 * Order a `BigInt` against a finite number with a fraction by exact
 * value: the number lies strictly between its floor and the next
 * integer, so the `BigInt` is below it exactly when it is at most
 * that floor. A non-finite number is incomparable.
 */
function compareBigIntNumber(left: bigint, right: number) : number | undefined {
    if (!Number.isFinite(right)) {
        return undefined;
    }

    return left <= BigInt(Math.floor(right)) ? -1 : 1;
}

/**
 * Deep value equality after null-unification. `smob`'s `isEqual`
 * covers primitives, `Date` (by time) and structural object/array
 * equality — so an object- or array-valued field is compared by
 * value rather than by reference.
 */
export function isValueEqual(a: unknown, b: unknown) : boolean {
    const [left, right] = alignBigInts(...alignDates(normalizeValue(a), normalizeValue(b)));

    if (typeof left === 'bigint' || typeof right === 'bigint') {
        return left === right;
    }

    return isEqual(left, right);
}

/**
 * Compare two values of the same comparable type
 * (number, bigint, string, boolean, Date); undefined marks
 * the pair as incomparable.
 */
export function compareValues(a: unknown, b: unknown) : number | undefined {
    const [first, second] = alignBigInts(...alignDates(a, b));

    const bothDates = first instanceof Date && second instanceof Date;
    const left = bothDates ? (first as Date).getTime() : first;
    const right = bothDates ? (second as Date).getTime() : second;

    if (typeof left === 'number' && typeof right === 'number') {
        if (Number.isNaN(left) || Number.isNaN(right)) {
            return undefined;
        }

        if (left === right) {
            return 0;
        }

        return left < right ? -1 : 1;
    }

    if (typeof left === 'bigint' && typeof right === 'number') {
        return compareBigIntNumber(left, right);
    }

    if (typeof left === 'number' && typeof right === 'bigint') {
        const output = compareBigIntNumber(right, left);

        return typeof output === 'undefined' ? output : -output;
    }

    if (
        (typeof left === 'bigint' && typeof right === 'bigint') ||
        (typeof left === 'string' && typeof right === 'string') ||
        (typeof left === 'boolean' && typeof right === 'boolean')
    ) {
        if (left === right) {
            return 0;
        }

        return left < right ? -1 : 1;
    }

    return undefined;
}

/**
 * The textual form of a value for string matching
 * (contains/startsWith/endsWith/regex); undefined
 * marks the value as non-textual.
 */
export function toText(input: unknown) : string | undefined {
    if (typeof input === 'string') {
        return input;
    }

    if (
        (typeof input === 'number' && Number.isFinite(input)) ||
        typeof input === 'bigint'
    ) {
        return `${input}`;
    }

    return undefined;
}

/**
 * Read an own property off a record-like parent; anything else
 * (null, scalars, arrays, inherited properties) resolves to the
 * absent value.
 */
export function resolveProperty(parent: unknown, name: string) : unknown {
    if (!isObject(parent) || !isPropertySet(parent, name)) {
        return null;
    }

    return normalizeValue(parent[name]);
}

/**
 * Resolve a dotted path by plain object traversal;
 * arrays on the path resolve to the absent value.
 */
export function resolvePath(input: unknown, path: string) : unknown {
    if (!path.includes('.')) {
        return resolveProperty(input, path);
    }

    const segments = path.split('.');

    let current : unknown = input;

    for (const segment of segments) {
        current = resolveProperty(current, segment as string);
    }

    return current;
}
