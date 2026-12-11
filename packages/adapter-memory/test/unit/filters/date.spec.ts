/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    castFilterValue,
    eq,
    gte,
    inArray,
    lt,
    ne,
} from '@rapiq/core';
import { compileFilters } from '../../../src';

const record = { created_at: new Date('2026-08-23T10:16:44.000Z') };

describe('filters: date operands', () => {
    it('should compare a wire string against a date value as an instant', () => {
        expect(compileFilters(gte('created_at', '2026-08-23T00:00:00.000Z'))(record)).toBeTruthy();
        expect(compileFilters(gte('created_at', '2026-08-24T00:00:00.000Z'))(record)).toBeFalsy();
        expect(compileFilters(lt('created_at', '2026-08-24T00:00:00.000Z'))(record)).toBeTruthy();
    });

    it('should match equality against a date value by instant', () => {
        expect(compileFilters(eq('created_at', '2026-08-23T10:16:44.000Z'))(record)).toBeTruthy();
        expect(compileFilters(eq('created_at', '2026-08-23T10:16:45.000Z'))(record)).toBeFalsy();
        expect(compileFilters(ne('created_at', '2026-08-23T10:16:44.000Z'))(record)).toBeFalsy();
    });

    it('should match list membership against a date value by instant', () => {
        const condition = inArray('created_at', [
            '2026-08-22T10:16:44.000Z',
            '2026-08-23T10:16:44.000Z',
        ]);

        expect(compileFilters(condition)(record)).toBeTruthy();
    });

    it('should keep a number incomparable against a date value', () => {
        // this backend infers temporality from the record value alone,
        // so an epoch number stays a guess it does not make.
        expect(compileFilters(eq('created_at', record.created_at.getTime()))(record)).toBeFalsy();
    });

    it('should not match a string which denotes no instant', () => {
        expect(compileFilters(eq('created_at', 'foo'))(record)).toBeFalsy();
        expect(compileFilters(gte('created_at', 'foo'))(record)).toBeFalsy();
    });

    it('should keep two strings compared as strings', () => {
        const textual = { created_at: '2026-08-23T10:16:44.000Z' };

        expect(compileFilters(eq('created_at', '2026-08-23T10:16:44.000Z'))(textual)).toBeTruthy();
        expect(compileFilters(eq('created_at', '2026-08-23T10:16:44Z'))(textual)).toBeFalsy();
    });

    it('should match a calendar date cast for a date format against a stored date string', () => {
        const textual = { birthday: '2024-01-01' };
        const cast = castFilterValue({ type: 'string', format: 'date' }, 'eq', '2024-01-01');

        expect(cast).toEqual({ success: true, value: '2024-01-01' });
        expect(compileFilters(eq('birthday', cast.success ? cast.value as string : ''))(textual)).toBeTruthy();
    });

    it('should compare the Date a date-typed field casts to against a date value', () => {
        const cast = castFilterValue('date', 'eq', '2026-08-23T12:16:44+02:00');
        const operand = cast.success ? cast.value as Date : new Date(NaN);

        expect(operand).toBeInstanceOf(Date);
        expect(compileFilters(eq('created_at', operand))(record)).toBeTruthy();
        expect(compileFilters(ne('created_at', operand))(record)).toBeFalsy();
        expect(compileFilters(gte('created_at', new Date('2026-08-23T00:00:00.000Z')))(record)).toBeTruthy();
        expect(compileFilters(lt('created_at', new Date('2026-08-23T00:00:00.000Z')))(record)).toBeFalsy();
        expect(compileFilters(inArray('created_at', [new Date('2026-08-22T00:00:00.000Z'), operand]))(record)).toBeTruthy();
    });

    it('should compare a Date operand against an ISO string the record holds as an instant', () => {
        const textual = { created_at: '2026-08-23T10:16:44.000Z' };
        const operand = new Date('2026-08-23T10:16:44.000Z');

        expect(compileFilters(eq('created_at', operand))(textual)).toBeTruthy();
        expect(compileFilters(gte('created_at', new Date('2026-08-23T00:00:00.000Z')))(textual)).toBeTruthy();
        expect(compileFilters(lt('created_at', new Date('2026-08-23T00:00:00.000Z')))(textual)).toBeFalsy();
        expect(compileFilters(inArray('created_at', [operand]))(textual)).toBeTruthy();
    });

    it('should keep strings and numbers strictly typed', () => {
        expect(compileFilters(eq('age', '18'))({ age: 18 })).toBeFalsy();
    });
});
