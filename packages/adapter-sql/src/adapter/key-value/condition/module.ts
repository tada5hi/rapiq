/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '@rapiq/core';
import { isCondition, isFilter, isFilters } from '@rapiq/core';

/**
 * The fields the leaves of a key-value table condition name (columns
 * of the side table), in tree order and without duplicates. A custom
 * condition that is neither a filter nor a group contributes none.
 *
 * @experimental
 */
export function collectKeyValueConditionFields(condition: ICondition | undefined) : string[] {
    const output : string[] = [];

    const walk = (input: ICondition) => {
        if (isFilters(input)) {
            for (const child of input.value) {
                walk(child);
            }

            return;
        }

        // an elemMatch interior names fields relative to the element,
        // not columns of the table, so it is not descended into.
        if (isFilter(input) && !output.includes(input.field)) {
            output.push(input.field);
        }
    };

    if (condition && isCondition(condition)) {
        walk(condition);
    }

    return output;
}
