/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isCondition } from './condition';
import { isFilters } from './collection';
import { isFilter } from './record';
import type { ICondition } from './types';

/**
 * The fields the leaves of a condition tree read, in tree order and
 * without duplicates. An `elemMatch` leaf contributes its own field and
 * is never descended into: its interior names fields relative to the
 * element. A custom condition that is neither a filter nor a group
 * contributes none.
 */
export function collectConditionFields(condition: ICondition | undefined) : string[] {
    const output : string[] = [];

    const walk = (input: ICondition) => {
        if (isFilters(input)) {
            for (const child of input.value) {
                walk(child);
            }

            return;
        }

        if (isFilter(input) && !output.includes(input.field)) {
            output.push(input.field);
        }
    };

    if (condition && isCondition(condition)) {
        walk(condition);
    }

    return output;
}
