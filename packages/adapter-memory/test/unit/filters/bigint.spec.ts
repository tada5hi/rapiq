/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Sort,
    Sorts,
    eq,
    gt,
    inArray,
    lt,
    ne,
} from '@rapiq/core';
import { compileFilters, compileSorts } from '../../../src';

// a driver hydrates a 64-bit integer column as a string
const record = { id: '9007199254740993' };

const big = (value: bigint) => value as unknown as string;

describe('filters: bigint operands', () => {
    it('should match equality against an integer string exactly', () => {
        expect(compileFilters(eq('id', big(9007199254740993n)))(record)).toBeTruthy();
        expect(compileFilters(eq('id', big(9007199254740992n)))(record)).toBeFalsy();
        expect(compileFilters(ne('id', big(9007199254740993n)))(record)).toBeFalsy();
    });

    it('should order integer strings numerically, not lexically', () => {
        const nine = { id: '9' };

        expect(compileFilters(lt('id', big(10n)))(nine)).toBeTruthy();
        expect(compileFilters(gt('id', big(10n)))(nine)).toBeFalsy();
        expect(compileFilters(gt('id', big(9007199254740992n)))(record)).toBeTruthy();
    });

    it('should match list membership against an integer string', () => {
        expect(compileFilters(inArray('id', [big(1n), big(9007199254740993n)]))(record)).toBeTruthy();
    });

    it('should read a safe integer number and a BigInt value alike', () => {
        expect(compileFilters(eq('id', big(7n)))({ id: 7 })).toBeTruthy();
        expect(compileFilters(gt('id', big(7n)))({ id: 8n })).toBeTruthy();
    });

    it('should read an integer number past 2^53 by its exact value', () => {
        expect(compileFilters(gt('id', big(5n)))({ id: 1e20 })).toBeTruthy();
        expect(compileFilters(eq('id', big(100000000000000000000n)))({ id: 1e20 })).toBeTruthy();
        expect(compileFilters(eq('id', big(9007199254740992n)))({ id: 9007199254740992 })).toBeTruthy();
        expect(compileFilters(gt('id', big(9007199254740991n)))({ id: 9007199254740992 })).toBeTruthy();
        // 2^53 + 1 is no double: the number spells 2^53 exactly.
        expect(compileFilters(eq('id', big(9007199254740993n)))({ id: 9007199254740992 })).toBeFalsy();
        expect(compileFilters(lt('id', big(9007199254740993n)))({ id: 9007199254740992 })).toBeTruthy();
    });

    it('should order a number with a fraction against a BigInt by exact value, never equal', () => {
        expect(compileFilters(gt('id', big(7n)))({ id: 7.5 })).toBeTruthy();
        expect(compileFilters(lt('id', big(8n)))({ id: 7.5 })).toBeTruthy();
        expect(compileFilters(lt('id', big(-7n)))({ id: -7.5 })).toBeTruthy();
        expect(compileFilters(gt('id', big(-8n)))({ id: -7.5 })).toBeTruthy();
        expect(compileFilters(eq('id', big(7n)))({ id: 7.5 })).toBeFalsy();
        expect(compileFilters(gt('id', big(1n)))({ id: NaN })).toBeFalsy();
        expect(compileFilters(lt('id', big(1n)))({ id: NaN })).toBeFalsy();
    });

    it('should keep a value no number nor integer text unequal and incomparable', () => {
        for (const id of ['7.0', 'abc']) {
            expect(compileFilters(eq('id', big(7n)))({ id })).toBeFalsy();
            expect(compileFilters(gt('id', big(1n)))({ id })).toBeFalsy();
        }
    });

    it('should sort BigInt record values numerically', () => {
        const records = [{ id: 10n }, { id: 9n }, { id: 9007199254740993n }];

        expect([...records].sort(compileSorts(new Sorts([new Sort('id')]))).map((item) => item.id))
            .toEqual([9n, 10n, 9007199254740993n]);
    });
});
