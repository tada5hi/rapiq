/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { SimpleParser } from '@rapiq/parser-simple';
import type { Leaf } from '../../requests/filters';
import type { Dialect } from './index';

const PREFIX : Record<Leaf['op'], string> = {
    eq: '', 
    ne: '!', 
    in: '', 
    gt: '>', 
    null: '',
};

/**
 * The legacy simple dialect (filters.md, Legacy simple input): one key
 * per field, an AND of leaves only. No compound, no array operator, no
 * field named twice, no one-value `in` (the comma list cannot tell it
 * from `eq`): anything else has no simple spelling.
 */
export const SIMPLE : Dialect = {
    name: 'simple',
    createParser: (registry) => new SimpleParser(registry),
    renderFilters: (condition) => {
        const leaves = condition.kind === 'and' ? condition.children : [condition];
        const output : Record<string, unknown> = {};

        for (const leaf of leaves) {
            if (leaf.kind !== 'leaf' || Object.hasOwn(output, leaf.field) || (leaf.op === 'in' && leaf.value.length < 2)) {
                return undefined;
            }

            // an own property even for '__proto__', as a parsed query string carries it.
            Object.defineProperty(output, leaf.field, {
                value: leaf.op === 'null' ? 'null' : `${PREFIX[leaf.op]}${leaf.value.join(',')}`,
                enumerable: true,
                writable: true,
                configurable: true,
            });
        }

        return output;
    },
    differences: {
        failsFast: false,
        groupsIssuesByRelation: true,
        reordersConjuncts: true,
        divergesOn: () => false,
        cannotCompare: () => false,
    },
};
