/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FieldType } from '@rapiq/core';

/**
 * A drizzle `dataType` split into its parts. drizzle 1.0 spells it
 * `'<type> <constraint>'` (`'number int32'`, `'string uuid'`,
 * `'object date'`, ...); a bare spelling (`'string'`, `'date'`, ...)
 * has no constraint.
 */
type DataType = {
    type: string,
    constraint?: string,
};

export function parseDataType(input: string) : DataType {
    const index = input.indexOf(' ');

    if (index === -1) {
        return { type: input };
    }

    return {
        type: input.substring(0, index),
        constraint: input.substring(index + 1),
    };
}

/**
 * Whether the column holds plain text, the only kind `ILIKE` applies
 * to: `'string'` without a constraint. A uuid, an enum (a pg enum
 * spells `'string enum'` too), a string-mode date or a text-encoded
 * number is none.
 */
export function isTextDataType(input: DataType) : boolean {
    return input.type === 'string' && typeof input.constraint === 'undefined';
}

/**
 * Whether the column maps a `Date` to the driver: `'object date'`, or
 * the bare `'date'`. A string-mode date column (`'string date'`,
 * `'string timestamp'`) takes the wire string as it is.
 */
export function isDateDataType(input: DataType) : boolean {
    return input.type === 'date' ||
        (input.type === 'object' && input.constraint === 'date');
}

/**
 * The field type of a drizzle `dataType`. Integer constraints (`int*`,
 * `uint*`, `year`) are `integer`; a column handing a `Date` to the
 * driver (`'object date'`: a timestamp or datetime, or a date column in
 * `date` mode) is a `date`; a date column in string mode
 * (`'string date'`) a `{ type: 'string', format: 'date' }`; a timestamp
 * or datetime column in string mode (`'string timestamp'`,
 * `'string datetime'`) a `{ type: 'string', format: 'date-time' }`; a
 * uuid column a `{ type: 'string', format: 'uuid' }`; a signed `bigint`
 * column (`'bigint int64'`) a `bigint`. An unsigned one
 * (`'bigint uint64'`), `buffer`, `array`,
 * `custom`, text-encoded numbers (`'string numeric'`, `'string int64'`)
 * and any other data type have none.
 */
export function toFieldType(input: DataType) : FieldType | undefined {
    const { type, constraint } = input;

    switch (type) {
        case 'boolean':
            return 'boolean';
        case 'bigint':
            // an unsigned 64-bit column holds values past the signed
            // 64-bit range a `bigint` field type admits.
            return constraint === 'uint64' ? undefined : 'bigint';
        case 'date':
            return 'date';
        case 'json':
            return 'json';
        case 'number':
            if (constraint && /^(?:u?int\d*|year)$/.test(constraint)) {
                return 'integer';
            }

            return 'number';
        case 'string':
            if (!constraint || constraint === 'enum') {
                return 'string';
            }

            if (constraint === 'uuid') {
                return { type: 'string', format: 'uuid' };
            }

            if (constraint === 'date') {
                return { type: 'string', format: 'date' };
            }

            if (constraint === 'datetime' || constraint === 'timestamp') {
                return { type: 'string', format: 'date-time' };
            }

            return undefined;
        case 'object':
            if (constraint === 'date') {
                return 'date';
            }

            if (constraint === 'json') {
                return 'json';
            }

            return undefined;
        default:
            return undefined;
    }
}
