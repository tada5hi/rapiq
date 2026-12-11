/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaError } from '../../errors';
import {
    getWildcardPrefix,
    isFreeFormKeyValid,
    isObject,
    isUnsafeKey,
    matchWildcard,
} from '../../utils';
import { assertWildcardEntries } from '../wildcard';
import type {
    FieldType,
    FieldTypeMismatch,
    FieldTypeName,
    FieldTypeNormalized,
} from './types';

const TYPE_NAMES : readonly string[] = [
    'string',
    'number',
    'integer',
    'bigint',
    'boolean',
    'date',
    'json',
] satisfies readonly FieldTypeName[];

const STRING_FORMATS : readonly string[] = ['date', 'date-time', 'uuid'];

/** The keys an object of each type may carry besides `type`. */
const TYPE_KEYS : Record<string, readonly string[]> = {
    string: ['format', 'enum'],
    number: ['enum'],
    integer: ['enum'],
};

/**
 * Whether `input` is a well-formed {@link FieldType}: a type name, or
 * an object naming one with the keys its type admits and nothing else
 * (a typo is refused, never ignored). `format` restricts a `string`
 * to one of the formats; `enum` restricts a `string`, `number` or
 * `integer` to one or more members of that type (a number member
 * finite and within the safe integer magnitude, an integer member a
 * safe integer); `format` and `enum` never go together. A key whose
 * value is `undefined` counts as absent.
 */
export function isFieldType(input: unknown) : input is FieldType {
    if (typeof input === 'string') {
        return TYPE_NAMES.includes(input);
    }

    if (!isObject(input) || typeof input.type !== 'string' || !TYPE_NAMES.includes(input.type)) {
        return false;
    }

    const admitted = TYPE_KEYS[input.type] || [];

    for (const [key, value] of Object.entries(input)) {
        if (key !== 'type' && typeof value !== 'undefined' && !admitted.includes(key)) {
            return false;
        }
    }

    const hasFormat = typeof input.format !== 'undefined';
    const hasEnum = typeof input.enum !== 'undefined';

    if (hasFormat && hasEnum) {
        return false;
    }

    if (hasFormat) {
        return typeof input.format === 'string' && STRING_FORMATS.includes(input.format);
    }

    if (hasEnum) {
        return isEnumOf(input.type, input.enum);
    }

    return true;
}

/**
 * Whether `input` is a non-empty list of members of `type`.
 */
function isEnumOf(type: string, input: unknown) : boolean {
    if (!Array.isArray(input) || input.length === 0) {
        return false;
    }

    // for-of reads a hole of a sparse array as undefined (every()
    // would skip it), so a hole is refused.
    for (const member of input) {
        if (!isEnumMember(type, member)) {
            return false;
        }
    }

    return true;
}

/**
 * A member of an enum of `type`: a string for `string`, a number the
 * cast can read back from the wire (finite and within the safe integer
 * magnitude) for `number`, a safe integer for `integer`.
 */
function isEnumMember(type: string, input: unknown) : boolean {
    switch (type) {
        case 'string':
            return typeof input === 'string';
        case 'number':
            return typeof input === 'number' &&
                Number.isFinite(input) &&
                Math.abs(input) <= Number.MAX_SAFE_INTEGER;
        case 'integer':
            return Number.isSafeInteger(input);
        default:
            return false;
    }
}

/**
 * The object form of a field type: a short name becomes
 * `{ type: name }`, an object is copied (enum members included) with
 * the keys whose value is `undefined` dropped.
 */
export function normalizeFieldType(input: FieldType) : FieldTypeNormalized {
    if (typeof input === 'string') {
        return { type: input } as FieldTypeNormalized;
    }

    const output : Record<string, unknown> = { type: input.type };

    if ('format' in input && typeof input.format !== 'undefined') {
        output.format = input.format;
    }

    if ('enum' in input && typeof input.enum !== 'undefined') {
        output.enum = [...input.enum];
    }

    return output as FieldTypeNormalized;
}

/**
 * Refuse a `types` map at definition time: a key that is a malformed
 * wildcard entry or carries a reserved segment (`__proto__`,
 * `constructor`, `prototype`), a value that is no {@link FieldType}.
 */
export function assertFieldTypes(input: Record<string, unknown>) : void {
    assertWildcardEntries(Object.keys(input));

    for (const [key, type] of Object.entries(input)) {
        if (isUnsafeKey(key)) {
            throw SchemaError.fieldTypeInvalid(key, 'a key segment must not be __proto__, constructor or prototype');
        }

        if (!isFieldType(type)) {
            throw SchemaError.fieldTypeInvalid(
                key,
                'it is neither a type name nor an object { type, format?, enum? } naming one, ' +
                'with format only on a string, enum (one or more members of the type) only on a string, ' +
                'number or integer, never both, and no other key',
            );
        }
    }
}

/**
 * Normalize a `types` map into a fresh copy, enum members included, so
 * a consumer mutating the copy never touches the schema.
 */
export function cloneFieldTypes(input: Record<string, FieldType>) : Record<string, FieldTypeNormalized> {
    const output : Record<string, FieldTypeNormalized> = {};

    for (const [key, type] of Object.entries(input)) {
        output[key] = normalizeFieldType(type);
    }

    return output;
}

/**
 * The type declared for `name`: the exact entry first, then the
 * wildcard entry (`'attributes.*'`) covering it, the longest prefix
 * winning.
 */
export function findFieldType(
    types: Record<string, FieldTypeNormalized> | undefined,
    name: string,
) : FieldTypeNormalized | undefined {
    if (!types) {
        return undefined;
    }

    if (Object.hasOwn(types, name)) {
        return types[name];
    }

    let match : string | undefined;

    for (const entry of Object.keys(types)) {
        const prefix = getWildcardPrefix(entry);

        if (
            typeof prefix !== 'undefined' &&
            name.startsWith(`${prefix}.`) &&
            (!match || prefix.length > match.length) &&
            isFreeFormKeyValid(name.substring(prefix.length + 1))
        ) {
            match = prefix;
        }
    }

    return typeof match === 'undefined' ? undefined : types[`${match}.*`];
}

/**
 * The verdict of a wildcard entry of the allow-list `allowed` on
 * `name`, as the resolver reads it before any exact entry: `true` when
 * an entry covers it with a valid free-form key after the prefix,
 * `false` when an entry matches but the key is invalid (`'attributes.*'`
 * itself), `undefined` when no entry matches.
 */
export function getWildcardVerdict(allowed: readonly string[], name: string) : boolean | undefined {
    const match = matchWildcard(allowed, name);

    return match ? isFreeFormKeyValid(match.key) : undefined;
}

function isSameFieldType(a: FieldTypeNormalized, b: FieldTypeNormalized) : boolean {
    if (a.type !== b.type || getFormat(a) !== getFormat(b)) {
        return false;
    }

    const left = getEnum(a);
    const right = getEnum(b);

    if (!left || !right) {
        return left === right;
    }

    return left.length === right.length && left.every((member, index) => member === right[index]);
}

function getFormat(type: FieldTypeNormalized) : string | undefined {
    return 'format' in type ? type.format : undefined;
}

function getEnum(type: FieldTypeNormalized) : readonly (string | number)[] | undefined {
    return 'enum' in type ? type.enum : undefined;
}

/** A type carrying neither a format nor an enum. */
function isPlain(type: FieldTypeNormalized) : boolean {
    return typeof getFormat(type) === 'undefined' && typeof getEnum(type) === 'undefined';
}

/**
 * Whether declaring `type` for a column of type `base` narrows (or
 * keeps) the values the column holds, never widens or contradicts
 * them. A short name reads as `{ type: name }`.
 *
 * - The same type (format and enum members alike) narrows itself.
 * - `{ type: 'string', format: 'uuid' }` and a string enum narrow a
 *   plain `string`; the formats `date` and `date-time` do not: an
 *   equality against stored text never matches a date operand spelled
 *   otherwise, so a date needs a date column.
 * - `integer` and a number or integer enum narrow a plain `number`; an
 *   integer enum narrows a plain `integer`; `integer` and an integer
 *   enum narrow `bigint`.
 * - An enum narrows an enum of the same type holding every member of
 *   it.
 * - `{ type: 'string', format: 'date' }` narrows a `date` column;
 *   `date` and `{ type: 'string', format: 'date-time' }` narrow each
 *   other.
 */
export function isFieldTypeNarrowing(type: FieldType, base: FieldType) : boolean {
    const declared = normalizeFieldType(type);
    const column = normalizeFieldType(base);

    if (isSameFieldType(declared, column)) {
        return true;
    }

    const members = getEnum(declared);
    const format = getFormat(declared);
    const columnMembers = getEnum(column);

    if (columnMembers) {
        return !!members &&
            declared.type === column.type &&
            members.every((member) => columnMembers.includes(member));
    }

    if (column.type === 'string' && getFormat(column) === 'date-time') {
        return declared.type === 'date';
    }

    if (!isPlain(column)) {
        return false;
    }

    switch (column.type) {
        case 'string':
            return declared.type === 'string' && (format === 'uuid' || !!members);
        case 'number':
            return declared.type === 'integer' || (declared.type === 'number' && !!members);
        case 'integer':
            return declared.type === 'integer' && !!members;
        case 'bigint':
            return declared.type === 'integer';
        case 'date':
            return declared.type === 'string' && (format === 'date' || format === 'date-time');
        default:
            return false;
    }
}

/**
 * The declared field types contradicting the columns their keys
 * address, for an adapter's schema assert: `columnTypeOf` answers the
 * field type a key's column maps to, or `undefined` for a key naming
 * no column (a relation path, a served key, a wildcard entry) or a
 * column no field type describes, which is not checked. A declared
 * type must narrow its column's type, never widen or contradict it
 * (see {@link isFieldTypeNarrowing}); a filters `arrays` entry (a JSON
 * array held in a plain string column) accepts `json`, the only type
 * core admits there. A mismatch carries both types normalized.
 *
 * @experimental
 */
export function collectFieldTypeMismatches(
    types: Record<string, FieldType> | undefined,
    columnTypeOf: (key: string) => FieldType | undefined,
    arrays: readonly string[] = [],
) : FieldTypeMismatch[] {
    const output : FieldTypeMismatch[] = [];

    for (const [key, input] of Object.entries(types || {})) {
        const base = columnTypeOf(key);

        if (!base) {
            continue;
        }

        const type = normalizeFieldType(input);
        const column = normalizeFieldType(base);

        if (
            !isFieldTypeNarrowing(type, column) &&
            !(
                type.type === 'json' &&
                column.type === 'string' &&
                isPlain(column) &&
                arrays.includes(key)
            )
        ) {
            output.push({
                key,
                type,
                column,
            });
        }
    }

    return output;
}
