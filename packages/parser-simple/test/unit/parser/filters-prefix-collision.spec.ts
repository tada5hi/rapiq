/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    SchemaRegistry,
    defineSchema,
    isParseError,
} from '@rapiq/core';
import { SimpleParser } from '../../../src';

function codes(fn: () => unknown) : (string | undefined)[] {
    try {
        fn();
    } catch (error) {
        if (isParseError(error)) {
            return error.issues.map((issue) => issue.code);
        }

        throw error;
    }

    return [];
}

/**
 * A key may be a field and the prefix of another key at once
 * (`filter[name]=a&filter[name.x]=b`). Neither key may swallow the other:
 * the field filters, and the dotted key is judged on its own, in either
 * key order.
 */
describe('src/parameter/filters (leaf next to a dotted key)', () => {
    let parser : SimpleParser;

    beforeEach(() => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'user' }));

        parser = new SimpleParser(registry);
    });

    it.each([
        [{ name: 'a', 'name.x': 'b' }],
        [{ 'name.x': 'b', name: 'a' }],
    ])('should keep the field and drop the dotted key of %j', (filters) => {
        const query = parser.parse({ filters }, { schema: 'user', parameters: ['filters'] });

        expect(query.filters.value).toEqual([
            expect.objectContaining({
                field: 'name',
                operator: 'eq',
                value: 'a',
            }),
        ]);
    });

    it.each([
        [{ name: 'a', 'name.x': 'b' }],
        [{ 'name.x': 'b', name: 'a' }],
    ])('should refuse the dotted key of %j under throwOnFailure', (filters) => {
        expect(codes(() => parser.parse({ filters }, {
            schema: 'user',
            throwOnFailure: true,
            parameters: ['filters'],
        }))).toEqual([ErrorCode.KEY_PATH_INVALID]);
    });
});
