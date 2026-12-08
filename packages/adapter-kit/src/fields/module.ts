/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IField, IFields } from '@rapiq/core';
import { Field, Fields, isField } from '@rapiq/core';

/**
 * A field, or every field of a selection, without its conditions (the
 * per-row `condition` and the `nameSuffixCondition` of a whole-prefix
 * read): what a query selects when no field condition operand is
 * force-projected. An internal field stays internal: it is selected either
 * way, and only the flag keeps it from the client.
 */
export function stripFieldConditions(input: IField) : IField;
export function stripFieldConditions(input: IFields) : IFields;
export function stripFieldConditions(input: IField | IFields) : IField | IFields {
    if (isField(input)) {
        return new Field(input.name, input.operator, undefined, undefined, input.internal);
    }

    return new Fields(input.value.map((field) => stripFieldConditions(field)));
}
