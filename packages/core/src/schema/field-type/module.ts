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
import type { FieldType, FieldTypeMismatch } from './types';

const SCALAR_TYPES : readonly string[] = [
    'string',
    'number',
    'integer',
    'bigint',
    'boolean',
    'date',
    'uuid',
    'json',
];

/**
 * Whether `input` is a well-formed {@link FieldType}: a scalar type
 * name or `{ enum: [...] }` with one or more members, each a string
 * or a finite number within the safe integer magnitude.
 */
export function isFieldType(input: unknown) : input is FieldType {
    if (typeof input === 'string') {
        return SCALAR_TYPES.includes(input);
    }

    if (!isObject(input) || !Array.isArray(input.enum) || (input.enum.length === 0)) {
        return false;
    }

    // an index loop: every() skips the holes of a sparse array.
    for (let i = 0; i < input.enum.length; i++) {
        if (!isEnumMember(input.enum[i])) {
            return false;
        }
    }

    return true;
}

/**
 * A string, or a number the cast can read back from the wire: finite
 * and within the safe integer magnitude.
 */
function isEnumMember(input: unknown) : boolean {
    return typeof input === 'string' || (
        typeof input === 'number' &&
        Number.isFinite(input) &&
        Math.abs(input) <= Number.MAX_SAFE_INTEGER
    );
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
            throw SchemaError.fieldTypeInvalid(key, 'it is neither a type name nor { enum: [...] } with at least one member');
        }
    }
}

/**
 * Clone a `types` map, enum members included, so a consumer mutating
 * the copy never touches the schema.
 */
export function cloneFieldTypes(input: Record<string, FieldType>) : Record<string, FieldType> {
    const output : Record<string, FieldType> = {};

    for (const [key, type] of Object.entries(input)) {
        output[key] = typeof type === 'string' ? type : { enum: [...type.enum] };
    }

    return output;
}

/**
 * The type declared for `name`: the exact entry first, then the
 * wildcard entry (`'attributes.*'`) covering it, the longest prefix
 * winning.
 */
export function findFieldType(
    types: Record<string, FieldType> | undefined,
    name: string,
) : FieldType | undefined {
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

function isEnumOf(
    type: FieldType,
    predicate: (member: string | number) => boolean,
) : boolean {
    return typeof type !== 'string' && type.enum.every(predicate);
}

/**
 * Whether declaring `type` for a column of type `base` narrows (or
 * keeps) the values the column holds, never widens or contradicts
 * them: `uuid` and a string enum narrow `string` (`date` does not: an
 * equality against stored text never matches a date operand spelled
 * otherwise, so a date needs a date column); `integer`
 * and a numeric enum narrow `number`; an integer enum narrows
 * `integer`; `integer` and an integer enum narrow `bigint`; an enum
 * narrows an enum holding every member of it (value and kind alike:
 * `'1'` is no member of `[1, 2]`).
 */
export function isFieldTypeNarrowing(type: FieldType, base: FieldType) : boolean {
    if (typeof base !== 'string') {
        const members = new Set<string | number>(base.enum);

        return isEnumOf(type, (member) => members.has(member));
    }

    if (type === base) {
        return true;
    }

    switch (base) {
        case 'string':
            return type === 'uuid' ||
                isEnumOf(type, (member) => typeof member === 'string');
        case 'number':
            return type === 'integer' ||
                isEnumOf(type, (member) => typeof member === 'number');
        case 'integer':
            return isEnumOf(type, (member) => Number.isSafeInteger(member));
        case 'bigint':
            return type === 'integer' ||
                isEnumOf(type, (member) => Number.isSafeInteger(member));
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
 * type must narrow its column's type, never widen or contradict it:
 * `uuid` and a string enum narrow `string` (`date` does not),
 * `integer` and a numeric enum narrow `number`, `integer` and an
 * integer enum narrow `bigint`, an enum narrows an
 * enum holding each of its members; a
 * filters `arrays` entry (a JSON array held in a string column)
 * accepts `json`, the only type core admits there.
 *
 * @experimental
 */
export function collectFieldTypeMismatches(
    types: Record<string, FieldType> | undefined,
    columnTypeOf: (key: string) => FieldType | undefined,
    arrays: readonly string[] = [],
) : FieldTypeMismatch[] {
    const output : FieldTypeMismatch[] = [];

    for (const [key, type] of Object.entries(types || {})) {
        const column = columnTypeOf(key);

        if (
            column &&
            !isFieldTypeNarrowing(type, column) &&
            !(type === 'json' && column === 'string' && arrays.includes(key))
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
