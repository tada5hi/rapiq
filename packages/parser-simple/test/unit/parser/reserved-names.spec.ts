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

function filters(key: string) : Record<string, unknown> {
    const output : Record<string, unknown> = {};

    // an own property, as a parsed query string carries it
    Object.defineProperty(output, key, {
        value: 'a',
        enumerable: true,
        writable: true,
        configurable: true,
    });

    return output;
}

/**
 * A reserved client key is refused before its mapping alias is resolved:
 * an alias named `constructor` must not turn it into an accepted key.
 */
describe('src/parameter (reserved names behind a mapping alias)', () => {
    let parser : SimpleParser;

    beforeEach(() => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            fields: { mapping: { constructor: 'name' } },
            filters: { mapping: { constructor: 'name' } },
            sorts: { mapping: { constructor: 'name' } },
        }));

        parser = new SimpleParser(registry);
    });

    const INPUTS : [string, Record<string, unknown>][] = [
        ['filters', { filters: filters('constructor') }],
        ['fields', { fields: ['constructor'] }],
        ['sorts', { sorts: ['constructor'] }],
    ];

    it.each(INPUTS)('should refuse the aliased reserved %s key under throwOnFailure', (parameter, input) => {
        expect(codes(() => parser.parse(input, {
            schema: 'user',
            throwOnFailure: true,
            parameters: [parameter as 'filters'],
        }))).toEqual([ErrorCode.KEY_INVALID]);
    });

    it.each(INPUTS)('should drop the aliased reserved %s key without polluting', (parameter, input) => {
        const before = Object.getOwnPropertyNames(Object.prototype).length;
        const query = parser.parse(input, { schema: 'user', parameters: [parameter as 'filters'] });

        expect(query.filters.value).toEqual([]);
        expect(query.sorts.value).toEqual([]);
        expect(query.fields.value.map((field) => field.name)).not.toContain('name');
        expect(Object.getOwnPropertyNames(Object.prototype)).toHaveLength(before);
    });
});
