/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ErrorCode } from '../../errors';

/**
 * The type a schema declares for one field key: what a filter value of
 * that field is read as, and what `describe()` publishes.
 */
export type FieldType = 'string' |
    'number' |
    'integer' |
    'bigint' |
    'boolean' |
    'date' |
    'uuid' |
    'json' |
    { enum: (string | number)[] };

/**
 * A declared field type and the type of the column its key names,
 * which the declaration does not narrow (see `SchemaError.fieldTypeMismatch`).
 *
 * @experimental
 */
export type FieldTypeMismatch = {
    key: string,
    type: FieldType,
    column: FieldType,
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
};

/**
 * @experimental
 */
export type FilterValueCastResult = {
    success: true,
    value: unknown,
} | {
    success: false,
    code: ErrorCode.FILTER_VALUE_TYPE_INVALID | ErrorCode.FILTER_OPERATOR_TYPE_INVALID,
};
