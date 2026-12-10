/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * The type a schema declares for one field key: what a filter value of
 * that field is read as, and what `describe()` publishes.
 */
export type FieldType =    | 'string' |
    'number' |
    'integer' |
    'boolean' |
    'date' |
    'uuid' |
    'json' |
    { enum: (string | number)[] };
