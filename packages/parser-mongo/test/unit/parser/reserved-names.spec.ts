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
import { MongoParser } from '../../../src';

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

function document(key: string) : Record<string, unknown> {
    const output : Record<string, unknown> = {};

    // an own property, as a parsed JSON body carries it
    Object.defineProperty(output, key, {
        value: { $eq: 'a' },
        enumerable: true,
        writable: true,
        configurable: true,
    });

    return output;
}

/**
 * A reserved name is never a filter key, even on a schema without an
 * allow-list, where every other identifier resolves.
 */
describe('src/parameter/filters (reserved names)', () => {
    let parser : MongoParser;

    beforeEach(() => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'user', relations: { allowed: ['realm'] } }));
        registry.add(defineSchema({ name: 'realm' }));

        parser = new MongoParser(registry);
    });

    it.each([
        '__proto__',
        'constructor',
        'prototype',
        'realm.constructor',
        'constructor.id',
    ])('should refuse %s as keyInvalid under throwOnFailure', (key) => {
        expect(codes(() => parser.parse({ filters: document(key) }, {
            schema: 'user',
            throwOnFailure: true,
            parameters: ['filters'],
        }))).toEqual([ErrorCode.KEY_INVALID]);
    });

    it('should drop a reserved key by default', () => {
        const query = parser.parse({ filters: document('constructor') }, { schema: 'user', parameters: ['filters'] });

        expect(query.filters.value).toEqual([]);
    });

    describe('behind a mapping alias', () => {
        beforeEach(() => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({ name: 'user', filters: { mapping: { constructor: 'name' } } }));

            parser = new MongoParser(registry);
        });

        it('should refuse the aliased reserved key under throwOnFailure', () => {
            expect(codes(() => parser.parse({ filters: document('constructor') }, {
                schema: 'user',
                throwOnFailure: true,
                parameters: ['filters'],
            }))).toEqual([ErrorCode.KEY_INVALID]);
        });

        it('should drop the aliased reserved key without polluting', () => {
            const before = Object.getOwnPropertyNames(Object.prototype).length;
            const query = parser.parse({ filters: document('constructor') }, { schema: 'user', parameters: ['filters'] });

            expect(query.filters.value).toEqual([]);
            expect(Object.getOwnPropertyNames(Object.prototype)).toHaveLength(before);
        });
    });
});
