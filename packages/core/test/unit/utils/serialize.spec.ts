/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { deserialize, serialize } from '../../../src';

describe('src/utils/serialize.ts', () => {
    it.each([
        [true, 'true'],
        [false, 'false'],
        [undefined, 'undefined'],
        [null, 'null'],
        [7, '7'],
        [1.5, '1.5'],
        ['John', '"John"'],
        [{ a: 1, b: [1, 'x'] }, '{"a":1,"b":[1,"x"]}'],
        [{ id: 9007199254740993n }, '{"id":"9007199254740993"}'],
        [{ pattern: /^a/i }, '{"pattern":"/^a/i"}'],
        [Symbol('x'), 'undefined'],
        [() => 1, 'undefined'],
    ])('should serialize %o', (input, expected) => {
        expect(serialize(input)).toEqual(expected);
    });

    it.each([
        ['7', 7],
        ['"7"', '7'],
        ['John', 'John'],
        ['007', '007'],
        ['true', true],
        ['null', null],
        ['{"a":1}', { a: 1 }],
        ['[1,"x"]', [1, 'x']],
        [7, 7],
    ])('should deserialize %o', (input, expected) => {
        expect(deserialize(input)).toEqual(expected);
    });

    it('should read undefined and NaN back', () => {
        expect(deserialize('undefined')).toBeUndefined();
        expect(deserialize('NaN')).toBeNaN();
    });

    it('should drop a __proto__ key', () => {
        const output = deserialize<Record<string, unknown>>('{"__proto__":{"x":1},"a":1}');

        expect(output).toEqual({ a: 1 });
        expect(Object.getPrototypeOf(output)).toBe(Object.prototype);
        expect(({} as Record<string, unknown>).x).toBeUndefined();
    });

    it('should round trip what it writes', () => {
        for (const input of [true, null, 7, 'John', '7', { a: [1, 'x'] }]) {
            expect(deserialize(serialize(input))).toEqual(input);
        }
    });

    it('should read a number past 16 digits back as its text and drop a __proto__ key', () => {
        expect(deserialize(serialize(1e16))).toEqual('10000000000000000');
        expect(deserialize(serialize(JSON.parse('{"__proto__":{"x":1},"a":1}')))).toEqual({ a: 1 });
    });
});
