/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode, SchemaRegistry, defineSchema } from '@rapiq/core';
import { SimpleParser } from '../../../src';
import { expectRejected } from '../../data';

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
        const issues = expectRejected(() => parser.parse({ filters }, {
            schema: 'user',
            throwOnFailure: true,
            parameters: ['filters'],
        }));

        expect(issues.map((issue) => issue.code)).toEqual([ErrorCode.KEY_PATH_INVALID]);
    });

    it.each([
        ['let a later whole array replace indexed values', { 'name.1': 'b', name: ['a'] }, ['a']],
        ['merge indexed values', { 'name.0': 'a', 'name.1': 'b' }, ['a', 'b']],
        ['merge indexed values into an earlier whole array', { name: ['a'], 'name.1': 'b' }, ['a', 'b']],
    ])('should %s (%j)', (_, filters, value) => {
        const query = parser.parse({ filters }, { schema: 'user', parameters: ['filters'] });

        expect(query.filters.value).toEqual([
            expect.objectContaining({
                field: 'name',
                operator: 'in',
                value,
            }),
        ]);
    });
});
