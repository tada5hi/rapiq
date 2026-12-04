/*
 * Copyright (c) 2025.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { BaseError, BaseParser } from '../../../src';
// internal guard: deliberately not part of the public surface
import { isUnsafeKey } from '../../../src/utils';

/**
 * The grouping helpers accumulate client-controlled path prefixes into
 * plain objects. A prefix naming an inherited `Object.prototype` member
 * must never reach the accumulator: neither by writing through it, nor
 * by being mistaken for an already-present group.
 */
class TestParser extends BaseParser {
    parse(input: unknown) {
        return input;
    }

    expand(input: Record<string, any>) {
        return this.expandObject(input);
    }

    group(input: Record<string, any>) {
        return this.groupObject(input);
    }

    groupObjectPaths(input: Record<string, any>) {
        return this.groupObjectByBasePath(input);
    }

    groupArrayPaths(input: string[]) {
        return this.groupArrayByBasePath(input);
    }

    groupArrayKeys(input: string[]) {
        return this.groupArrayByKeyPath(input);
    }
}

const POLLUTING_PREFIXES = ['__proto__', 'constructor', 'prototype'];

describe('src/parser/base.ts (prototype pollution)', () => {
    let parser : TestParser;

    beforeEach(() => {
        parser = new TestParser();
    });

    afterEach(() => {
        // a leak here would silently corrupt every later spec
        delete (Object.prototype as any).polluted;
        delete (Object.prototype as any).isAdmin;
    });

    // the grouping helpers accumulate into null-prototype maps: a reserved
    // segment is an ordinary (own) map key there, passed on for the
    // resolver to refuse as `keyInvalid`.
    it('should keep a reserved prefix as an own key of groupObjectByBasePath', () => {
        for (const prefix of POLLUTING_PREFIXES) {
            const output = parser.groupObjectPaths({ [`${prefix}.polluted`]: 'ASC' });

            expect(Object.hasOwn(output, prefix)).toBeTruthy();
            expect(({} as any).polluted).toBeUndefined();
        }
    });

    it('should keep a reserved prefix as an own key of groupArrayByBasePath', () => {
        for (const prefix of POLLUTING_PREFIXES) {
            const output = parser.groupArrayPaths([`${prefix}.polluted`]);

            expect(Object.hasOwn(output, prefix)).toBeTruthy();
            expect(({} as any).polluted).toBeUndefined();
        }
    });

    it('should keep a reserved prefix as an own key of groupArrayByKeyPath', () => {
        for (const prefix of POLLUTING_PREFIXES) {
            const output = parser.groupArrayKeys([`${prefix}.polluted`]);

            expect(output[prefix]).toEqual(['polluted']);
            expect(({} as any).polluted).toBeUndefined();
        }
    });

    it('should not pollute Object.prototype via expandObject', () => {
        for (const prefix of POLLUTING_PREFIXES) {
            expect(() => parser.expand({ [`${prefix}.polluted`]: 'x' }))
                .toThrow(BaseError);

            expect(({} as any).polluted).toBeUndefined();
        }
    });

    it('should not reassign the prototype via groupObject', () => {
        // a computed key is an OWN property named `__proto__`,
        // unlike the literal form which sets the prototype instead
        expect(() => parser.group({ ['__proto__']: { polluted: 'x' } }))
            .toThrow(BaseError);

        expect(({} as any).polluted).toBeUndefined();
    });

    it('should still group a legitimate dotted path', () => {
        expect(parser.groupArrayKeys(['items.realm.id']))
            .toEqual({ 'items.realm': ['id'] });

        expect(parser.groupArrayPaths(['items.id']))
            .toEqual({ items: ['id'] });
    });

    /**
     * `parseKey` accepts an optional numeric group prefix ("0:items.title"),
     * so a reserved segment can arrive carrying one. The guard has to strip
     * the prefix the same way, or the rejection is trivially bypassed.
     */
    it('should flag a reserved segment behind a group prefix', () => {
        expect(isUnsafeKey('0:__proto__.polluted')).toBe(true);
        expect(isUnsafeKey('12:constructor.name')).toBe(true);
        expect(isUnsafeKey('0:prototype')).toBe(true);
        expect(isUnsafeKey('0:items.__proto__')).toBe(true);
    });

    it('should not flag a legitimate grouped key', () => {
        expect(isUnsafeKey('0:items.title')).toBe(false);
        expect(isUnsafeKey('items.title')).toBe(false);
        expect(isUnsafeKey('constructorName')).toBe(false);
    });

    it('should not pollute through a group-prefixed reserved segment while grouping', () => {
        for (const prefix of POLLUTING_PREFIXES) {
            parser.groupArrayPaths([`0:${prefix}.polluted`]);
            parser.groupArrayKeys([`0:${prefix}.polluted`]);

            expect(({} as any).polluted).toBeUndefined();
        }
    });

    it('should not treat a field merely containing a reserved word as hostile', () => {
        expect(parser.groupArrayKeys(['constructorName']))
            .toBeDefined();

        expect(parser.groupArrayPaths(['reconstructor.id']))
            .toEqual({ reconstructor: ['id'] });
    });
});
