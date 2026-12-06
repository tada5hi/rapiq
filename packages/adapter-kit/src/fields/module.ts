/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IFields } from '@rapiq/core';
import { Field, Fields } from '@rapiq/core';

/**
 * The fields without their conditions: what a query selects when no
 * field condition operand is force-projected.
 */
export function stripFieldConditions(fields: IFields) : IFields {
    return new Fields(fields.value.map((field) => new Field(field.name, field.operator)));
}
