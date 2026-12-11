/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode } from '../../errors';
import { FILTER_OPERATOR_SEMANTICS } from '../../parameter/filters/plan/constants';
import type { FilterOperatorFamily } from '../../parameter/filters/plan/types';
import { toCanonicalUuid, toDate } from '../../utils';
import type { FieldType, FilterValueCastOptions, FilterValueCastResult } from './types';

type Kind = Exclude<FieldType, { enum: unknown }> | 'enum';

const TEXT_KINDS : readonly Kind[] = ['string', 'uuid', 'enum'];

/**
 * The types an operator family applies to; a family not listed
 * applies to every type.
 */
const FAMILY_KINDS : Partial<Record<FilterOperatorFamily, readonly Kind[]>> = {
    anchored: TEXT_KINDS,
    regex: TEXT_KINDS,
    ordering: ['string', 'number', 'integer', 'bigint', 'date', 'uuid', 'enum'],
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

const INVALID = Symbol('invalid');

function kindOf(type: FieldType) : Kind {
    return typeof type === 'string' ? type : 'enum';
}

function toNumber(value: unknown) : number | typeof INVALID {
    let output : number;

    if (typeof value === 'number') {
        output = value;
    } else if (typeof value === 'bigint') {
        output = Number(value);

        // a BigInt past the double range reads Infinity, which BigInt() refuses.
        if (!Number.isFinite(output) || BigInt(output) !== value) {
            return INVALID;
        }
    } else if (typeof value === 'string' && NUMERIC_TEXT.test(value)) {
        output = Number(value);
    } else {
        return INVALID;
    }

    if (!Number.isFinite(output) || Math.abs(output) > Number.MAX_SAFE_INTEGER) {
        return INVALID;
    }

    return output;
}

function toBigInt(value: unknown) : bigint | typeof INVALID {
    let output : bigint;

    if (typeof value === 'bigint') {
        output = value;
    } else if (typeof value === 'number') {
        // a number past the safe magnitude no longer names one integer.
        if (!Number.isSafeInteger(value)) {
            return INVALID;
        }

        output = BigInt(value);
    } else if (typeof value === 'string' && INTEGER_TEXT.test(value)) {
        output = BigInt(value);
    } else {
        return INVALID;
    }

    return output >= BIGINT_MIN && output <= BIGINT_MAX ? output : INVALID;
}

function toEnumMember(
    members: readonly (string | number)[],
    value: unknown,
    caseSensitive: boolean,
) : string | number | typeof INVALID {
    // an exact member wins over a coerced one (`1` in `['1', 1]`).
    if (
        (typeof value === 'string' || typeof value === 'number') &&
        members.includes(value)
    ) {
        return value;
    }

    for (const member of members) {
        if (typeof member === 'number') {
            if (toNumber(value) === member) {
                return member;
            }

            continue;
        }

        if (typeof value !== 'string' && typeof value !== 'number') {
            continue;
        }

        const text = String(value);

        if (caseSensitive ? text === member : text.toLowerCase() === member.toLowerCase()) {
            return member;
        }
    }

    return INVALID;
}

function castScalar(type: FieldType, value: unknown, options: FilterValueCastOptions) : unknown {
    if (value === null || typeof value === 'undefined') {
        return value;
    }

    if (typeof type !== 'string') {
        return toEnumMember(type.enum, value, options.caseSensitive ?? false);
    }

    switch (type) {
        case 'string': {
            if (
                typeof value === 'string' ||
                typeof value === 'number' ||
                typeof value === 'boolean' ||
                typeof value === 'bigint'
            ) {
                return String(value);
            }

            return INVALID;
        }
        case 'number':
            return toNumber(value);
        case 'integer': {
            const output = toNumber(value);

            return output !== INVALID && Number.isSafeInteger(output) ? output : INVALID;
        }
        case 'bigint':
            return toBigInt(value);
        case 'boolean': {
            if (typeof value === 'boolean') {
                return value;
            }

            if (typeof value === 'string') {
                const text = value.toLowerCase();

                if (text === 'true' || text === 'false') {
                    return text === 'true';
                }
            }

            return INVALID;
        }
        case 'date': {
            // a string (the wire) or a Date (a built query); an epoch
            // number is refused, so every dialect reads the same input.
            if (typeof value !== 'string' && !(value instanceof Date)) {
                return INVALID;
            }

            const date = toDate(value);

            if (!date) {
                return INVALID;
            }

            // a bare calendar date names a day, not an instant: kept
            // as written, an adapter binds it to a date column as that
            // day instead of reading UTC midnight in the host's zone.
            if (typeof value === 'string' && CALENDAR_DATE.test(value)) {
                return value;
            }

            const iso = date.toISOString();

            // a Date holds milliseconds only: digits past them (a
            // timestamp(6) column) are kept, or an equality misses
            // the row stored with them.
            const fraction = typeof value === 'string' ? SUB_MILLISECOND.exec(value) : null;

            return fraction ? `${iso.slice(0, -5)}.${fraction[1]}Z` : iso;
        }
        case 'uuid':
            return (typeof value === 'string' && toCanonicalUuid(value)) || INVALID;
        default:
            return value;
    }
}

/**
 * Read the operand of a filter on a field of the declared `type`:
 * cast it to the type, or refuse it (`FILTER_VALUE_TYPE_INVALID`), or
 * refuse the operator itself where the type does not support it
 * (`FILTER_OPERATOR_TYPE_INVALID`).
 *
 * Equality, ordering and membership operands are cast (each element of
 * a membership list); anchored, regex, arithmetic, existence,
 * cardinality and structural operands pass unchanged once the operator
 * fits the type. `null` (and `undefined`) is never cast or refused, as
 * an element of a list neither: a type never forbids the null check.
 * An empty string is read by the type like any other text: a `string`
 * (and an enum holding `''`) keeps it, every other type refuses it. A
 * `bigint` reads integer text, a safe integer or a `BigInt` within
 * the signed 64-bit range and casts it to a `BigInt`, so a value past
 * 2^53 keeps every digit. A
 * `date` reads a string or a `Date` (an epoch number is refused): a
 * bare calendar date (`YYYY-MM-DD`) stays as written, a timestamp
 * becomes its UTC ISO string, keeping fractional seconds past
 * milliseconds as written.
 * An operator outside the semantics table passes unchanged (the planner
 * refuses it later).
 *
 * @experimental
 */
export function castFilterValue(
    type: FieldType,
    operator: string,
    value: unknown,
    options: FilterValueCastOptions = {},
) : FilterValueCastResult {
    if (!Object.hasOwn(FILTER_OPERATOR_SEMANTICS, operator)) {
        return { success: true, value };
    }

    const { family } = FILTER_OPERATOR_SEMANTICS[operator as keyof typeof FILTER_OPERATOR_SEMANTICS];
    const kinds = FAMILY_KINDS[family];

    if (kinds && !kinds.includes(kindOf(type))) {
        return { success: false, code: ErrorCode.FILTER_OPERATOR_TYPE_INVALID };
    }

    if (!CAST_FAMILIES.includes(family) || type === 'json') {
        return { success: true, value };
    }

    if (family === 'membership' && Array.isArray(value)) {
        const output : unknown[] = [];

        for (const element of value) {
            const cast = castScalar(type, element, options);

            if (cast === INVALID) {
                return { success: false, code: ErrorCode.FILTER_VALUE_TYPE_INVALID };
            }

            output.push(cast);
        }

        return { success: true, value: output };
    }

    const cast = castScalar(type, value, options);

    if (cast === INVALID) {
        return { success: false, code: ErrorCode.FILTER_VALUE_TYPE_INVALID };
    }

    return { success: true, value: cast };
}

/**
 * Whether a dialect or an encoder reads the filter value of a field of
 * the declared `type` as text for the cast step, instead of through
 * its untyped scalar grammar: every type but `json`, which is never
 * cast and so keeps the untyped wire reading (`7` stays a number).
 * An undeclared type reads untyped too.
 *
 * @experimental
 */
export function readsFilterValueAsText(type: FieldType | undefined) : type is FieldType {
    return typeof type !== 'undefined' && type !== 'json';
}
