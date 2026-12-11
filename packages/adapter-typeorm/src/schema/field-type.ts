/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FieldType, FieldTypeNormalized } from '@rapiq/core';
import type { EntityMetadata } from 'typeorm';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata.js';
import {
    BIGINT_COLUMN_TYPES,
    DATE_COLUMN_FORMATS,
    FLOAT_COLUMN_TYPES,
    INTEGER_COLUMN_TYPES,
    TEXT_COLUMN_TYPES,
    UUID_COLUMN_TYPES,
} from '../adapter/column-type';

const BOOLEAN_COLUMN_TYPES : ReadonlySet<string> = new Set(['boolean', 'bool']);

const JSON_COLUMN_TYPES : ReadonlySet<string> = new Set(['json', 'jsonb', 'simple-json']);

const ENUM_COLUMN_TYPES : ReadonlySet<string> = new Set(['enum', 'simple-enum']);

/**
 * The enum type of a column's members: a string enum, an integer enum
 * when every member is a safe integer, a number enum when every member
 * is a finite number; `undefined` for mixed members.
 */
function deriveEnumType(members: readonly (string | number)[]) : FieldTypeNormalized | undefined {
    const strings = members.every((member) => typeof member === 'string');

    if (strings) {
        return { type: 'string', enum: [...members] as [string, ...string[]] };
    }

    const integers = members.every((member) => Number.isSafeInteger(member));

    if (integers) {
        return { type: 'integer', enum: [...members] as [number, ...number[]] };
    }

    const numbers = members.every((member) => typeof member === 'number' && Number.isFinite(member));

    if (numbers) {
        return { type: 'number', enum: [...members] as [number, ...number[]] };
    }

    return undefined;
}

/**
 * The field type a column's values have, `undefined` for a column no
 * field type describes: exact decimals (hydrated as strings),
 * time-only and array columns (`simple-array` included), an enum of
 * mixed string and number members, an unsigned 64-bit integer column
 * and every other spelling. A signed 64-bit integer column is a
 * `bigint`, a timestamp column (with or without a
 * zone) a `date`, a date-only column a `{ type: 'string', format: 'date' }`
 * and a uuid column a `{ type: 'string', format: 'uuid' }`.
 *
 * A column declared by its design type (`@Column() name: string`)
 * reads `String`, `Boolean` and `Date` as such; `Number` is the
 * driver's integer column (`number` on oracle, a decimal).
 */
export function deriveColumnType(column: ColumnMetadata) : FieldType | undefined {
    if (column.isArray) {
        return undefined;
    }

    if (column.type === String) {
        return 'string';
    }

    if (column.type === Boolean) {
        return 'boolean';
    }

    if (column.type === Date) {
        return 'date';
    }

    const type : unknown = column.type === Number ?
        column.entityMetadata.connection.driver.normalizeType(column) :
        column.type;

    if (typeof type !== 'string') {
        return undefined;
    }

    if (TEXT_COLUMN_TYPES.has(type) || type === 'citext') {
        return 'string';
    }

    if (INTEGER_COLUMN_TYPES.has(type)) {
        return 'integer';
    }

    if (BIGINT_COLUMN_TYPES.has(type)) {
        // an unsigned 64-bit column holds values past the signed
        // 64-bit range a `bigint` field type admits.
        if (column.unsigned || type === 'unsigned big int') {
            return undefined;
        }

        return 'bigint';
    }

    if (FLOAT_COLUMN_TYPES.has(type)) {
        return 'number';
    }

    if (BOOLEAN_COLUMN_TYPES.has(type)) {
        return 'boolean';
    }

    if (Object.hasOwn(DATE_COLUMN_FORMATS, type)) {
        return DATE_COLUMN_FORMATS[type] === 'date' ?
            { type: 'string', format: 'date' } :
            'date';
    }

    if (UUID_COLUMN_TYPES.has(type)) {
        return { type: 'string', format: 'uuid' };
    }

    if (JSON_COLUMN_TYPES.has(type)) {
        return 'json';
    }

    if (ENUM_COLUMN_TYPES.has(type) && column.enum && column.enum.length > 0) {
        return deriveEnumType(column.enum);
    }

    return undefined;
}

/**
 * The field types of the entity's columns by property path, hidden
 * (`select: false`) and virtual join columns excluded, like the
 * derived allow-lists. A `filters.arrays` entry (`arrays`) keeps only
 * a `json` type: core admits no other one there, and the JSON array
 * of a text column stays untyped.
 */
export function deriveColumnTypes(
    metadata: EntityMetadata,
    arrays: readonly string[] = [],
) : Record<string, FieldType> {
    const output : Record<string, FieldType> = {};

    for (const column of metadata.columns) {
        if (!column.isSelect || column.isVirtual) {
            continue;
        }

        const type = deriveColumnType(column);

        if (type && (type === 'json' || !arrays.includes(column.propertyPath))) {
            output[column.propertyPath] = type;
        }
    }

    return output;
}
