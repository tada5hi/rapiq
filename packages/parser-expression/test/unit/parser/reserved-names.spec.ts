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
import { ExpressionParser } from '../../../src';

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
 * A reserved name is never a filter key, even on a schema without an
 * allow-list, where every other identifier resolves.
 */
describe('src/parameter/filters (reserved names)', () => {
    let parser : ExpressionParser;

    beforeEach(() => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'user', relations: { allowed: ['realm'] } }));
        registry.add(defineSchema({ name: 'realm' }));

        parser = new ExpressionParser(registry);
    });

    it.each([
        '__proto__',
        'constructor',
        'prototype',
        'realm.constructor',
        'constructor.id',
    ])('should refuse %s as keyInvalid', (key) => {
        expect(codes(() => parser.parse({ filters: `eq(${key},'a')` }, {
            schema: 'user',
            parameters: ['filters'],
        }))).toEqual([ErrorCode.KEY_INVALID]);
    });

    it('should still accept an ordinary key of the open schema', () => {
        const query = parser.parse({ filters: 'eq(name,\'a\')' }, { schema: 'user', parameters: ['filters'] });

        expect(query.filters.value).toHaveLength(1);
    });
});
