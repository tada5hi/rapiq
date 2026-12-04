/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { flattenIssueItems } from '@ebec/core';
import { ErrorCode, ParseError, isParseError } from '@rapiq/core';
import { SimpleParser } from '../../../src';

/**
 * The per-parameter parsers keep their own accumulators keyed by a
 * client-controlled path prefix, so core's hardened grouping helpers do
 * not cover them. A prefix naming an inherited member must never be
 * written through, whatever syntax it arrives in — including behind the
 * numeric group prefix the key grammar allows ("0:items.title").
 */
describe('src/parameter (prototype pollution)', () => {
    let parser : SimpleParser;

    beforeEach(() => {
        parser = new SimpleParser();
    });

    afterEach(() => {
        for (const key of ['polluted', 'a', '__DEFAULT__', 'isAdmin']) {
            delete (Object.prototype as any)[key];
        }
    });

    const HOSTILE = [
        '__proto__',
        'constructor',
        'prototype',
        '0:__proto__',
        '1:constructor',
        '12:prototype',
    ];

    const propertyCount = () => Object.getOwnPropertyNames(Object.prototype).length;

    // a reserved segment in a key is a key the resolver refuses
    // (`keyInvalid`) under the failure policy, as in every dialect: dropped
    // by default, raised under throwOnFailure, and never written through.
    const KEYED : [string, (prefix: string) => Record<string, unknown>][] = [
        ['fields', (prefix) => ({ fields: [`${prefix}.a`, `${prefix}.polluted`] })],
        ['sort', (prefix) => ({ sort: [`${prefix}.a`] })],
        ['relations', (prefix) => ({ relations: [`${prefix}.a`] })],
        ['filters', (prefix) => ({ filters: { [`${prefix}.a`]: '1' } })],
    ];

    describe.each(KEYED)('a %s key', (_, build) => {
        it.each(HOSTILE)('should drop a %s key without polluting', (prefix) => {
            const before = propertyCount();

            const output = parser.parse(build(prefix));

            expect(output.fields.value).toEqual([]);
            expect(output.sorts.value).toEqual([]);
            expect(output.relations.value).toEqual([]);
            expect(output.filters.value).toEqual([]);

            expect(propertyCount()).toBe(before);
            expect(({} as any).a).toBeUndefined();
            expect(({} as any).polluted).toBeUndefined();
        });

        it.each(HOSTILE)('should refuse a %s key as keyInvalid under throwOnFailure', (prefix) => {
            const before = propertyCount();
            let error : unknown;

            try {
                parser.parse(build(prefix), { throwOnFailure: true });
            } catch (e) {
                error = e;
            }

            expect(isParseError(error)).toBeTruthy();

            const codes = isParseError(error) ?
                flattenIssueItems([...error.issues]).map((issue) => issue.code) :
                [];

            expect(codes.length).toBeGreaterThan(0);
            expect(codes.every((code) => code === ErrorCode.KEY_INVALID)).toBeTruthy();

            expect(propertyCount()).toBe(before);
            expect(({} as any).a).toBeUndefined();
        });
    });

    it.each(['__proto__', 'constructor', 'prototype'])('should refuse an object nested below %s as hostile filters input', (name) => {
        const before = propertyCount();
        const filters : Record<string, unknown> = {};

        // an own property, as a parsed query string or JSON body carries it
        Object.defineProperty(filters, name, {
            value: { polluted: '1' },
            enumerable: true,
            writable: true,
            configurable: true,
        });

        expect(() => parser.parse({ filters })).toThrow(ParseError);
        expect(propertyCount()).toBe(before);
        expect(({} as any).polluted).toBeUndefined();
    });

    it.each(HOSTILE)('should not pollute via a %s pagination key', (prefix) => {
        const before = propertyCount();

        // pagination never groups its keys, so the guard runs explicitly
        // in the parser: a hostile key is rejected typed, not ignored
        expect(() => parser.parse({ pagination: { [prefix]: { polluted: '1' } } }))
            .toThrow(ParseError);

        expect(propertyCount()).toBe(before);
        expect(({} as any).polluted).toBeUndefined();
    });

    it('should not pollute via a nested hostile pagination key', () => {
        const before = propertyCount();

        // a computed key is an OWN property (unlike a bare `__proto__`
        // literal, which JS neutralizes before the parser ever sees it)
        expect(() => parser.parse({ pagination: { limit: { ['__proto__']: { polluted: '1' } } } }))
            .toThrow(ParseError);

        expect(propertyCount()).toBe(before);
        expect(({} as any).polluted).toBeUndefined();
    });

    it('should still parse legitimate pagination input', () => {
        const output = parser.parse({ pagination: { limit: 10, offset: 5 } });

        expect(output.pagination.limit).toEqual(10);
        expect(output.pagination.offset).toEqual(5);
    });

    it('should still parse a legitimate grouped sort key', () => {
        const output = parser.parse({ sort: ['0:name'] });

        expect(output.sorts.value.map((sort) => sort.name)).toEqual(['name']);
    });
});
