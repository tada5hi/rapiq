/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode } from '../../errors';
import { FILTER_OPERATOR_SEMANTICS } from '../../parameter/filters/plan/constants';
import type { FilterOperatorFamily } from '../../parameter/filters/plan/types';
import { deserialize, toCanonicalUuid, toDate } from '../../utils';
import { normalizeFieldType } from './module';
import type {
    FieldType,
    FieldTypeNormalized,
    FilterValueCastOptions,
    FilterValueCastResult,
    ValueCastResult,
} from './types';

/**
 * What a cast and an operator family tell apart in a normalized field
 * type: the type, its format or its enum.
 */
type Kind = 'string' |
    'string:date' |
    'string:date-time' |
    'string:uuid' |
    'string:enum' |
    'number' |
    'number:enum' |
    'integer' |
    'integer:enum' |
    'bigint' |
    'boolean' |
    'date' |
    'json';

const TEXT_KINDS : readonly Kind[] = ['string', 'string:uuid', 'string:enum'];

/**
 * The kinds an operator family applies to; a family not listed
 * applies to every kind.
 */
const FAMILY_KINDS : Partial<Record<FilterOperatorFamily, readonly Kind[]>> = {
    anchored: TEXT_KINDS,
    regex: TEXT_KINDS,
    ordering: [
        'string',
        'string:date',
        'string:date-time',
        'string:uuid',
        'string:enum',
        'number',
        'number:enum',
        'integer',
        'integer:enum',
        'bigint',
        'date',
    ],
    arithmetic: ['number', 'integer'],
    cardinality: ['json'],
    structural: ['json'],
};

/** The families whose operand is read as a value of the field's type. */
const CAST_FAMILIES : readonly FilterOperatorFamily[] = ['equality', 'ordering', 'membership'];

const NUMERIC_TEXT = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;

const INTEGER_TEXT = /^[-+]?\d+$/;

/** The range of a signed 64-bit integer, what a bigint column holds. */
const BIGINT_MIN = -(2n ** 63n);
const BIGINT_MAX = (2n ** 63n) - 1n;

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The fractional seconds of a timestamp finer than milliseconds. */
const SUB_MILLISECOND = /:\d{2}\.(\d{4,})/;

function kindOf(type: FieldTypeNormalized) : Kind {
    if ('enum' in type && typeof type.enum !== 'undefined') {
        return `${type.type as 'string' | 'number' | 'integer'}:enum`;
    }

    if ('format' in type && typeof type.format !== 'undefined') {
        return `string:${type.format}`;
    }

    return type.type;
}

function toNumber(value: unknown) : ValueCastResult<number> {
    let output : number;

    if (typeof value === 'number') {
        output = value;
    } else if (
        typeof value === 'bigint' ||
        (typeof value === 'string' && NUMERIC_TEXT.test(value))
    ) {
        output = Number(value);
    } else {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    // a number is a double: finite is all it takes (text or a BigInt
    // past 2^53 reads as the nearest double, as a JS number does).
    // Only `integer` caps the magnitude at the safe integer range.
    if (!Number.isFinite(output)) {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    return { success: true, data: output };
}

/**
 * The safe integer a value names: a number or a `BigInt` as given, a
 * string by the numeric text grammar (`'10'`, `'10.0'` and `'1e1'` are
 * ten; `'1.5'`, `'5abc'` and padded text are refused). The read of an
 * `integer` field, and of the limit and offset of a page.
 *
 * @experimental
 */
export function toSafeInteger(value: unknown) : ValueCastResult<number> {
    const output = toNumber(value);

    return output.success && Number.isSafeInteger(output.data) ? output : { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
}

function toBigInt(value: unknown) : ValueCastResult<bigint> {
    let output : bigint;

    if (typeof value === 'bigint') {
        output = value;
    } else if (typeof value === 'number') {
        // a number past the safe magnitude no longer names one integer.
        if (!Number.isSafeInteger(value)) {
            return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
        }

        output = BigInt(value);
    } else if (typeof value === 'string' && INTEGER_TEXT.test(value)) {
        output = BigInt(value);
    } else {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    if (output < BIGINT_MIN || output > BIGINT_MAX) {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    return { success: true, data: output };
}

function toEnumMember(
    members: readonly (string | number)[],
    value: unknown,
    caseSensitive: boolean,
) : ValueCastResult<string | number> {
    // an exact member wins over a coerced one (`1` in `['1', 1]`).
    if (
        (typeof value === 'string' || typeof value === 'number') &&
        members.includes(value)
    ) {
        return { success: true, data: value };
    }

    for (const member of members) {
        if (typeof member === 'number') {
            const read = toNumber(value);

            if (read.success && read.data === member) {
                return { success: true, data: member };
            }

            continue;
        }

        if (typeof value !== 'string' && typeof value !== 'number') {
            continue;
        }

        const text = String(value);

        if (caseSensitive ? text === member : text.toLowerCase() === member.toLowerCase()) {
            return { success: true, data: member };
        }
    }

    return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
}

/**
 * A timestamp string or a `Date` as its UTC ISO string, keeping digits
 * past milliseconds as written (a `Date` holds milliseconds only, and
 * an equality would miss the row a timestamp(6) column stored with
 * them).
 */
function toDateTimeString(value: unknown) : ValueCastResult<string> {
    if (typeof value === 'string' && CALENDAR_DATE.test(value)) {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    if (typeof value !== 'string' && !(value instanceof Date)) {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    const date = toDate(value);

    if (!date) {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    const iso = date.toISOString();
    const fraction = typeof value === 'string' ? SUB_MILLISECOND.exec(value) : null;

    return { success: true, data: fraction ? `${iso.slice(0, -5)}.${fraction[1]}Z` : iso };
}

/**
 * A `Date` or an ISO date or date-time string as a `Date`: a bare
 * calendar date is UTC midnight, a zone-less timestamp UTC. Digits
 * past milliseconds are refused unless they are all zeros (a `Date`
 * cannot hold them, and rounding would select other rows).
 */
function toDateValue(value: unknown) : ValueCastResult<Date> {
    if (typeof value !== 'string' && !(value instanceof Date)) {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    if (typeof value === 'string') {
        const extra = SUB_MILLISECOND.exec(value)?.[1]?.substring(3);

        if (extra && !/^0+$/.test(extra)) {
            return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
        }
    }

    const date = toDate(value);

    return date ? { success: true, data: date } : { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
}

/**
 * A json operand read with `deserialize` (a string) or as given: a
 * scalar a comparison can match, never `undefined`, a non-finite
 * number, an object or an array.
 */
function toJsonScalar(value: unknown, native: boolean) : ValueCastResult<unknown> {
    let output = typeof value === 'string' && !native ? deserialize(value) : value;

    // JSON has no BigInt: a safe one is its number, any other would be
    // read back rounded.
    if (typeof output === 'bigint') {
        if (!Number.isSafeInteger(Number(output))) {
            return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
        }

        output = Number(output);
    }

    if (
        typeof output === 'undefined' ||
        (typeof output === 'number' && !Number.isFinite(output)) ||
        (typeof output === 'object' && output !== null)
    ) {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    return { success: true, data: output };
}

/** The kinds whose operand a native document can only hold in another form. */
const STRICT_EXEMPT_KINDS : readonly Kind[] = ['date', 'string:date-time', 'json'];

/**
 * Whether the cast of `value` to `output` changed its form, which a
 * strict cast refuses (see `FilterValueCastOptions.strict`).
 */
function isConverted(kind: Kind, value: unknown, output: unknown) : boolean {
    if (STRICT_EXEMPT_KINDS.includes(kind)) {
        return false;
    }

    if (kind === 'bigint') {
        return typeof value !== 'bigint' && typeof value !== 'number';
    }

    return value !== output;
}

function castScalar(
    type: FieldTypeNormalized,
    value: unknown,
    options: FilterValueCastOptions,
) : ValueCastResult<unknown> {
    if (value === null || typeof value === 'undefined') {
        return { success: true, data: value };
    }

    const output = readScalar(type, value, options);

    if (options.strict && output.success && isConverted(kindOf(type), value, output.data)) {
        return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
    }

    return output;
}

function readScalar(
    type: FieldTypeNormalized,
    value: unknown,
    options: FilterValueCastOptions,
) : ValueCastResult<unknown> {
    if ('enum' in type && typeof type.enum !== 'undefined') {
        return toEnumMember(type.enum, value, options.caseSensitive ?? false);
    }

    switch (kindOf(type)) {
        case 'string': {
            if (
                typeof value === 'string' ||
                typeof value === 'number' ||
                typeof value === 'boolean' ||
                typeof value === 'bigint'
            ) {
                return { success: true, data: String(value) };
            }

            return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
        }
        case 'string:date':
            // a `Date` names an instant, no calendar day without a zone.
            return typeof value === 'string' && CALENDAR_DATE.test(value) && toDate(value) ?
                { success: true, data: value } :
                { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
        case 'string:date-time':
            return toDateTimeString(value);
        case 'string:uuid': {
            const uuid = typeof value === 'string' ? toCanonicalUuid(value) : undefined;

            return uuid ? { success: true, data: uuid } : { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
        }
        case 'number':
            return toNumber(value);
        case 'integer':
            return toSafeInteger(value);
        case 'bigint':
            return toBigInt(value);
        case 'boolean': {
            if (typeof value === 'boolean') {
                return { success: true, data: value };
            }

            if (typeof value === 'string') {
                const text = value.toLowerCase();

                if (text === 'true' || text === 'false') {
                    return { success: true, data: text === 'true' };
                }
            }

            return { success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } };
        }
        case 'date':
            return toDateValue(value);
        case 'json':
            return toJsonScalar(value, options.native ?? false);
        default:
            return { success: true, data: value };
    }
}

/**
 * Read the operand of a filter on a field of the declared `type`:
 * cast it to the type, or refuse it (`FILTER_VALUE_TYPE_INVALID`), or
 * refuse the operator itself where the type does not support it
 * (`FILTER_OPERATOR_TYPE_INVALID`). A short name reads as
 * `{ type: name }`.
 *
 * The rule: `type` is the JS value the AST carries, `format` and
 * `enum` only restrict it.
 *
 * - `string` keeps text (a number, a boolean or a `BigInt` becomes its
 *   text); `format: 'date'` admits an RFC 3339 full-date only, kept as
 *   written (a `Date` is refused: it names an instant, no calendar
 *   day); `format: 'date-time'` admits a timestamp string or a `Date`
 *   and yields its UTC ISO string, keeping digits past milliseconds as
 *   written (a bare date is refused); `format: 'uuid'` yields the
 *   canonical lowercase uuid.
 * - `number` yields a finite number, `integer` a safe integer;
 *   `bigint` reads integer text, a safe integer or a
 *   `BigInt` within the signed 64-bit range and yields a `BigInt`, so
 *   a value past 2^53 keeps every digit; `boolean` reads `true` or
 *   `false` (case-folded).
 * - `date` yields a `Date`: it reads a `Date` (kept as given), an ISO
 *   timestamp (an offset applied, a zone-less one UTC) or a bare
 *   calendar date (UTC midnight). Digits past milliseconds are refused
 *   unless all zeros, an epoch number is refused.
 * - `json` reads a string with `deserialize` (destr: `'7'` is `7`,
 *   `'"7"'` the string `'7'`, text that is no JSON stays as written);
 *   a result that is `undefined`, a non-finite number, an object or an
 *   array is refused. A non-string operand is judged as given.
 * - An enum yields the member the operand names: a string member
 *   case-folded unless `caseSensitive`, a number member by value.
 *
 * Equality, ordering and membership operands are cast (each element of
 * a membership list); anchored, regex, arithmetic, existence,
 * cardinality and structural operands pass unchanged once the operator
 * fits the type. `null` (and `undefined`) is never cast or refused, as
 * an element of a list neither: a type never forbids the null check.
 * An empty string is read by the type like any other text: a `string`
 * (and an enum holding `''`) keeps it, every other type refuses it.
 * An operator outside the semantics table passes unchanged (the planner
 * refuses it later).
 *
 * With `strict` (a native document that is stored and evaluated as
 * written) an operand the type would have to convert is refused
 * instead: text for a `boolean`, `number`, `integer` or `bigint`, a
 * number, boolean or `BigInt` for a `string`, a `BigInt` for a `number`
 * or `integer`, a uuid that is not canonical, an enum member named in
 * another case or type. A `bigint` admits a `BigInt` and a safe integer
 * number, the form a JSON document holds an integer in (the result is
 * the `BigInt` either way). `date` and `format: 'date-time'` read as
 * without `strict`, since a JSON document holds a date as a string
 * only; `json` is not judged.
 *
 * @experimental
 */
export function castFilterValue(
    input: FieldType,
    operator: string,
    value: unknown,
    options: FilterValueCastOptions = {},
) : FilterValueCastResult {
    if (!Object.hasOwn(FILTER_OPERATOR_SEMANTICS, operator)) {
        return { success: true, data: value };
    }

    const type = normalizeFieldType(input);
    const { family } = FILTER_OPERATOR_SEMANTICS[operator as keyof typeof FILTER_OPERATOR_SEMANTICS];
    const kinds = FAMILY_KINDS[family];

    if (kinds && !kinds.includes(kindOf(type))) {
        return { success: false, error: { code: ErrorCode.FILTER_OPERATOR_TYPE_INVALID } };
    }

    if (!CAST_FAMILIES.includes(family)) {
        return { success: true, data: value };
    }

    if (family === 'membership' && Array.isArray(value)) {
        const output : unknown[] = [];

        for (const element of value) {
            const cast = castScalar(type, element, options);

            if (!cast.success) {
                return cast;
            }

            output.push(cast.data);
        }

        return { success: true, data: output };
    }

    return castScalar(type, value, options);
}

/**
 * Whether a dialect or an encoder reads the filter value of a field of
 * the declared `type` as text for the cast step, instead of through
 * its untyped scalar grammar: every declared type, `json` included (its
 * cast reads the raw text with `deserialize`). An undeclared type reads
 * untyped.
 *
 * @experimental
 */
export function readsFilterValueAsText(type: FieldType | undefined) : type is FieldType {
    return typeof type !== 'undefined';
}
