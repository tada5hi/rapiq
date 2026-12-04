/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '@rapiq/core';
import { FilterFieldOperator, isFilter, isFilters } from '@rapiq/core';

export type CollectedFilterPath = {
    /** the field, relative to the innermost elemMatch target */
    path: string,
    /** the enclosing elemMatch targets, outermost first */
    targets: string[],
    /** the field is the target of an array operator (elemMatch, size) */
    array: boolean,
};

/** Every field a parsed filter tree addresses, with the elemMatch targets it sits in. */
export function collectFilterPaths(input: ICondition, targets: string[] = []) : CollectedFilterPath[] {
    if (isFilters(input)) {
        return input.value.flatMap((child) => collectFilterPaths(child, targets));
    }

    if (!isFilter(input)) {
        throw new Error(`An unexpected condition (${input.operator}) is in the parsed tree.`);
    }

    const array = input.operator === FilterFieldOperator.ELEM_MATCH || input.operator === FilterFieldOperator.SIZE;
    const output = [{
        path: input.field, 
        targets, 
        array, 
    }];

    if (input.operator === FilterFieldOperator.ELEM_MATCH) {
        output.push(...collectFilterPaths(input.value as ICondition, [...targets, input.field]));
    }

    return output;
}
