/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode, SchemaRegistry, defineSchema } from '@rapiq/core';
import { SimpleParser } from '../../../src';
import { expectRejected } from '../../data';

// A reserved client key is refused before its mapping alias resolves: an alias
// named `constructor` never turns it into an accepted key (the simple filters
// group their keys on their own, so this dialect has its own path for it).

const registry = new SchemaRegistry();
const mapping = { constructor: 'name' };

registry.add(defineSchema({
    name: 'user',
    fields: { mapping },
    filters: { mapping },
    sorts: { mapping },
}));

const parser = new SimpleParser(registry);

/** `{ constructor: 'a' }` as an own key, as a parsed query string carries it. */
const filters = Object.defineProperty({}, 'constructor', { value: 'a', enumerable: true });

const INPUTS : ['filters' | 'fields' | 'sorts', Record<string, unknown>][] = [
    ['filters', { filters }],
    ['fields', { fields: ['constructor'] }],
    ['sorts', { sorts: ['constructor'] }],
];

describe('src/parameter (reserved names behind a mapping alias)', () => {
    it.each(INPUTS)('should refuse the aliased reserved %s key under throwOnFailure', (parameter, input) => {
        const issues = expectRejected(() => parser.parse(input, {
            schema: 'user', 
            throwOnFailure: true, 
            parameters: [parameter], 
        }));

        expect(issues.map((issue) => issue.code)).toEqual([ErrorCode.KEY_INVALID]);
    });

    it.each(INPUTS)('should drop the aliased reserved %s key by default', (parameter, input) => {
        const query = parser.parse(input, { schema: 'user', parameters: [parameter] });

        expect([...query.filters.value, ...query.sorts.value, ...query.fields.value.filter((field) => field.name === 'name')]).toEqual([]);
    });
});
