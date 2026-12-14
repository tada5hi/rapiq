/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ErrorCode } from '../../errors';
import type { Result } from '../../types';

/**
 * A format restricting a `string` field: an RFC 3339 full-date
 * (`'date'`), an RFC 3339 date-time (`'date-time'`) or a uuid.
 */
export type StringFormat = 'date' | 'date-time' | 'uuid';

/**
 * A type name, the short form of `{ type: name }`.
 */
export type FieldTypeName = 'string' |
    'number' |
    'integer' |
    'bigint' |
    'boolean' |
    'date' |
    'json';

/**
 * The full form of a field type: `type` names the JS value a filter
 * operand carries in the AST, `format` and `enum` only restrict it.
 */
export type FieldTypeObject = {
    type: 'string',
    format?: StringFormat,
    enum?: never,
} | {
    type: 'string',
    enum: [string, ...string[]],
    format?: never,
} | {
    type: 'number' | 'integer',
    enum?: [number, ...number[]],
} | {
    type: 'bigint' | 'boolean' | 'date' | 'json',
};

/**
 * The type a schema declares for one field key: what a filter value of
 * that field is read as, and what `describe()` publishes. A short name
 * is `{ type: name }`; a schema stores the object form
 * ({@link FieldTypeNormalized}).
 */
export type FieldType = FieldTypeName | FieldTypeObject;

/**
 * A field type in the object form a schema stores and publishes.
 */
export type FieldTypeNormalized = FieldTypeObject;

/**
 * A declared field type and the type of the column its key names,
 * which the declaration does not narrow (see `SchemaError.fieldTypeMismatch`).
 *
 * @experimental
 */
export type FieldTypeMismatch = {
    key: string,
    type: FieldTypeNormalized,
    column: FieldTypeNormalized,
};

/**
 * @experimental
 */
export type FilterValueCastOptions = {
    /**
     * Match an enum member exactly instead of case-folded
     * (the field is listed in `filters.caseSensitive`).
     */
    caseSensitive?: boolean,
    /**
     * The operand is a native value of the input document (the mongo
     * dialect), not wire text: a `json` string is kept as given instead
     * of being read with `deserialize`.
     */
    native?: boolean,
    /**
     * Refuse (`FILTER_VALUE_TYPE_INVALID`) an operand the type would
     * have to convert, instead of converting it: for a native document
     * that is evaluated as written later. `date`,
     * `{ type: 'string', format: 'date-time' }` and `json` are exempt,
     * `null` is never refused.
     */
    strict?: boolean,
};

/**
 * The outcome of a helper reading one value as a type: the value, or
 * the refusal of a value the type cannot read.
 *
 * @experimental
 */
export type ValueCastResult<T> = Result<T, {
    code: ErrorCode.FILTER_VALUE_TYPE_INVALID,
}>;

/**
 * @experimental
 */
export type FilterValueCastResult = Result<unknown, {
    code: ErrorCode.FILTER_VALUE_TYPE_INVALID | ErrorCode.FILTER_OPERATOR_TYPE_INVALID,
}>;
