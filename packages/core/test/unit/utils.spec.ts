/*
 * Copyright (c) 2021.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Parameter,
    isObject,
    isPropertySet,
    normalizeParameter,
    parseKey,
    resolveAliasedKey,
    stringifyKey,
    toCanonicalUuid,
    toDate,
} from '../../src';
import { applyMapping } from '../../src/utils';

describe('src/utils/*.ts', () => {
    it('should get name by alias', () => {
        let data = applyMapping('a.b.c', {
            a: 'p',
            'b.c': 'a',
        });

        expect(data).toEqual('p.a');

        data = applyMapping('a.b.c', {
            a: 'p',
            c: 'a',
        });
        expect(data).toEqual('p.b.a');

        data = applyMapping('a.b.c.d.e', {
            a: 'z',
            'c.d': 'y',
        });
        expect(data).toEqual('z.b.y.e');
    });

    it('should parse keys', () => {
        expect(parseKey('name')).toEqual({
            name: 'name',
            group: undefined,
            path: '',
        });
        expect(parseKey('items.realm.name')).toEqual({
            name: 'name',
            group: undefined,
            path: 'items.realm',
        });
        expect(parseKey('0:items.name')).toEqual({
            name: 'name',
            group: '0',
            path: 'items',
        });
        expect(parseKey('!invalid')).toEqual({ name: '!invalid' });
    });

    it('should stringify keys', () => {
        expect(stringifyKey({ name: 'name' })).toEqual('name');
        expect(stringifyKey({ name: 'name', path: 'items' })).toEqual('items.name');
        expect(stringifyKey({
            name: 'name',
            path: 'items',
            group: '0',
        })).toEqual('0:items.name');
    });

    it('should round-trip parse & stringify', () => {
        expect(stringifyKey(parseKey('0:items.realm.name'))).toEqual('0:items.realm.name');
    });

    it('should detect plain objects', () => {
        expect(isObject({})).toBeTruthy();
        expect(isObject([])).toBeFalsy();
        expect(isObject(null)).toBeFalsy();
        expect(isObject('foo')).toBeFalsy();
    });

    it('should detect set properties', () => {
        expect(isPropertySet({ foo: undefined }, 'foo')).toBeTruthy();
        expect(isPropertySet({}, 'foo' as never)).toBeFalsy();
    });
});

describe('src/utils/input.ts', () => {
    const createError = (canonical: string, alias: string) => new Error(`ambiguous: ${canonical}/${alias}`);

    it('should read the canonical key when only it is set', () => {
        expect(resolveAliasedKey({ sorts: '-id' }, 'sorts', 'sort', createError)).toEqual('-id');
    });

    it('should read the alias when only it is set', () => {
        expect(resolveAliasedKey({ sort: '-id' }, 'sorts', 'sort', createError)).toEqual('-id');
    });

    it('should throw when both spellings carry a real value', () => {
        expect(() => resolveAliasedKey(
            { sorts: '-id', sort: 'name' },
            'sorts',
            'sort',
            createError,
        )).toThrow();
    });

    it('should return undefined when neither spelling is present', () => {
        expect(resolveAliasedKey({}, 'sorts', 'sort', createError)).toBeUndefined();
    });

    it('should let a real alias win over an explicitly undefined canonical key', () => {
        expect(resolveAliasedKey(
            { sorts: undefined, sort: '-id' },
            'sorts',
            'sort',
            createError,
        )).toEqual('-id');
    });

    it('should return undefined, not throw, when both spellings are present but undefined', () => {
        expect(resolveAliasedKey(
            { sorts: undefined, sort: undefined },
            'sorts',
            'sort',
            createError,
        )).toBeUndefined();
    });

    it('should treat a prototype-inherited key as absent, not defined', () => {
        // an array inherits `sort` (Array.prototype.sort) without ever
        // owning it: a bare `typeof input[key] !== 'undefined'` read
        // would see it as a defined alias and misfire.
        expect(resolveAliasedKey([], 'sorts', 'sort', createError)).toBeUndefined();
    });
});

describe('src/utils/parameter.ts', () => {
    it('should fold the deprecated sort spelling onto sorts', () => {
        expect(normalizeParameter(Parameter.SORT)).toBe(Parameter.SORTS);
        expect(normalizeParameter('sort')).toBe('sorts');
    });

    it('should pass every other parameter through unchanged', () => {
        expect(normalizeParameter('fields')).toBe('fields');
        expect(normalizeParameter('filters')).toBe('filters');
        expect(normalizeParameter('pagination')).toBe('pagination');
        expect(normalizeParameter('relations')).toBe('relations');
        expect(normalizeParameter('sorts')).toBe('sorts');
    });

    it('should keep the deprecated enum member value stable', () => {
        expect(Parameter.SORT).toBe('sort');
        expect(Parameter.SORTS).toBe('sorts');
    });
});

describe('src/utils/date.ts', () => {
    it('should coerce wire strings to an instant', () => {
        expect(toDate('2026-08-23T10:16:44.000Z')?.toISOString())
            .toEqual('2026-08-23T10:16:44.000Z');
        expect(toDate('2026-08-23')?.toISOString())
            .toEqual('2026-08-23T00:00:00.000Z');
    });

    it('should pass a valid date through untouched', () => {
        const input = new Date('2026-08-23T10:16:44.000Z');

        expect(toDate(input)).toBe(input);
    });

    it('should read a number as an epoch timestamp in milliseconds', () => {
        expect(toDate(1787480204000)?.toISOString())
            .toEqual('2026-08-23T10:16:44.000Z');
    });

    it('should read a zone-less date-time as utc', () => {
        // `new Date()` reads one in the HOST's zone, which would make
        // the same filter select different rows on different machines.
        expect(toDate('2026-08-23T10:16:44')?.toISOString())
            .toEqual('2026-08-23T10:16:44.000Z');
        expect(toDate('2026-08-23 10:16:44')?.toISOString())
            .toEqual('2026-08-23T10:16:44.000Z');
    });

    it('should honour an explicit offset', () => {
        expect(toDate('2026-08-23T10:16:44Z')?.toISOString())
            .toEqual('2026-08-23T10:16:44.000Z');
        expect(toDate('2026-08-23T10:16:44+02:00')?.toISOString())
            .toEqual('2026-08-23T08:16:44.000Z');
        expect(toDate('2026-08-23T10:16:44+0200')?.toISOString())
            .toEqual('2026-08-23T08:16:44.000Z');
        expect(toDate('2026-08-23T08:16:44-02:00')?.toISOString())
            .toEqual('2026-08-23T10:16:44.000Z');
    });

    it('should read fractional seconds', () => {
        expect(toDate('2026-08-23T10:16:44.123Z')?.toISOString())
            .toEqual('2026-08-23T10:16:44.123Z');
        expect(toDate('2026-08-23T10:16:44.1Z')?.toISOString())
            .toEqual('2026-08-23T10:16:44.100Z');
    });

    it('should reject a day the calendar does not have', () => {
        // `new Date('2026-02-30')` rolls over to March 2 instead:
        // a typo would silently query a different day.
        expect(toDate('2026-02-30')).toBeUndefined();
        expect(toDate('2026-02-29')).toBeUndefined();
        expect(toDate('2026-04-31')).toBeUndefined();
        expect(toDate('2026-13-01')).toBeUndefined();
        expect(toDate('2026-00-10')).toBeUndefined();
        expect(toDate('2026-08-00')).toBeUndefined();
        expect(toDate('2026-08-32')).toBeUndefined();
    });

    it('should accept the days the calendar does have', () => {
        expect(toDate('2026-02-28')?.toISOString()).toEqual('2026-02-28T00:00:00.000Z');
        expect(toDate('2028-02-29')?.toISOString()).toEqual('2028-02-29T00:00:00.000Z');
        expect(toDate('2026-12-31T23:59:59.999Z')?.toISOString())
            .toEqual('2026-12-31T23:59:59.999Z');
    });

    it('should reject an out-of-range clock', () => {
        expect(toDate('2026-08-23T24:00:00')).toBeUndefined();
        expect(toDate('2026-08-23T10:60:00')).toBeUndefined();
        expect(toDate('2026-08-23T10:16:60')).toBeUndefined();
    });

    it('should reject forms outside the documented iso grammar', () => {
        // implementation-defined in `new Date()`, so portable only if
        // rejected: 'August 23, 2026' parses, and '2026' silently
        // means January 1st.
        expect(toDate('August 23, 2026')).toBeUndefined();
        expect(toDate('2026')).toBeUndefined();
        expect(toDate('2026-08')).toBeUndefined();
        expect(toDate('23.08.2026')).toBeUndefined();
        expect(toDate('2026-08-23T10')).toBeUndefined();
    });

    it('should reject values which do not denote an instant', () => {
        expect(toDate('foo')).toBeUndefined();
        expect(toDate('')).toBeUndefined();
        expect(toDate(new Date('foo'))).toBeUndefined();
        expect(toDate(null)).toBeUndefined();
        expect(toDate(undefined)).toBeUndefined();
        expect(toDate(true)).toBeUndefined();
        expect(toDate({})).toBeUndefined();
        expect(toDate(NaN)).toBeUndefined();
    });
});

describe('src/utils/uuid.ts', () => {
    const uuid = '3f2a5c1e-8b7d-4e2f-9a1b-0c3d5e7f9a2b';

    it.each([
        uuid,
        uuid.toUpperCase(),
        `{${uuid}}`,
        uuid.replace(/-/g, ''),
        '3f2a-5c1e-8b7d-4e2f-9a1b-0c3d-5e7f-9a2b',
    ])('should spell %s canonically', (input) => {
        expect(toCanonicalUuid(input)).toEqual(uuid);
    });

    it.each([
        '',
        'not-a-uuid',
        `${uuid}0`,
        `{${uuid}`,
        `-${uuid}`,
    ])('should refuse %j', (input) => {
        expect(toCanonicalUuid(input)).toBeUndefined();
    });
});
