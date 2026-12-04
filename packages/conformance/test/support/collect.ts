/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '@rapiq/core';
import { FilterFieldOperator, isFilter, isFilters } from '@rapiq/core';

export type CollectedFilterPath = {
    /** the field of the condition, relative to the innermost target */
    path: string,
    /**
     * The enclosing elemMatch targets, outermost first ([] at the top
     * level): the chain encoding of oracle.ts.
     */
    targets: string[],
    /** the field is the target of an array operator (elemMatch, size) */
    array: boolean,
};

const ARRAY_OPERATORS : string[] = [
    FilterFieldOperator.ELEM_MATCH,
    FilterFieldOperator.SIZE,
];

function collect(input: ICondition, targets: string[], output: CollectedFilterPath[]) : void {
    if (isFilters(input)) {
        for (const child of input.value) {
            collect(child, targets, output);
        }

        return;
    }

    if (!isFilter(input)) {
        throw new Error(`An unexpected condition (${input.operator}) is in the parsed tree.`);
    }

    output.push({
        path: input.field,
        targets,
        array: ARRAY_OPERATORS.includes(input.operator),
    });

    if (input.operator === FilterFieldOperator.ELEM_MATCH) {
        collect(input.value as ICondition, [...targets, input.field], output);
    }
}

/**
 * Every field a parsed filter tree addresses, with the target chain of
 * the elemMatch interiors it sits in.
 */
export function collectFilterPaths(input: ICondition) : CollectedFilterPath[] {
    const output : CollectedFilterPath[] = [];

    collect(input, [], output);

    return output;
}
