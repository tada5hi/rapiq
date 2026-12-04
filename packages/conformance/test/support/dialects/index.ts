/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { SchemaRegistry } from '@rapiq/core';
import type { AbstractCondition } from '../../requests/filters';
import type { QueryParser } from '../outcome';
import { EXPRESSION } from './expression';
import { MONGO } from './mongo';
import { SIMPLE } from './simple';

export type Dialect = {
    name: string,
    createParser: (registry: SchemaRegistry) => QueryParser,
    /** the condition in this dialect's filters spelling; undefined when it has none */
    renderFilters: (condition: AbstractCondition) => unknown,
    /** the documented differences the agreement property tolerates */
    differences: {
        /** it stops at the first key violation (guide/errors.md, The raise condition) */
        failsFast: boolean,
        /** it records one issue per rejected relation, not per key (guide/errors.md) */
        groupsIssuesByRelation: boolean,
        /** it orders its root conjuncts its own way (filters.md, Legacy simple input) */
        reordersConjuncts: boolean,
        /** its parsed tree of `condition` is not comparable with the other dialects' */
        divergesOn: (condition: AbstractCondition) => boolean,
        /** it refuses `condition` for a dialect reason, so the outcome is not comparable */
        cannotCompare: (condition: AbstractCondition) => boolean,
    },
};

/** Every parser dialect; each property runs in all of them. */
export const DIALECTS : Dialect[] = [SIMPLE, EXPRESSION, MONGO];

