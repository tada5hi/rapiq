/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    castFilterValue,
    defineSchema,
    readsFilterValueAsText,
    toSafeInteger,
} from '../../../src';
import { findFieldType } from '../../../src/schema/field-type/module';
import type { FieldType, FilterValueCastOptions } from '../../../src';

const UUID = '3f2a5c1e-8b7d-4e2f-9a1b-0c3d5e7f9a2b';

type Row = [FieldType, string, unknown, unknown, FilterValueCastOptions?];

const DATE = { type: 'string', format: 'date' } as const;
const DATE_TIME = { type: 'string', format: 'date-time' } as const;
const UUID_TYPE = { type: 'string', format: 'uuid' } as const;

describe('src/schema/field-type (castFilterValue)', () => {
    const casts : Row[] = [
        ['integer', 'eq', '007', 7],
        ['integer', 'eq', 12, 12],
        [{ type: 'integer' }, 'eq', '12', 12],
        ['string', 'eq', '', ''],
        [{ type: 'string', enum: ['', 'a'] }, 'eq', '', ''],
        ['number', 'eq', '1.5', 1.5],
        ['number', 'lt', '-2e3', -2000],
        ['number', 'gt', '1e20', 1e20],
        ['number', 'eq', 1e300, 1e300],
        ['number', 'eq', '9007199254740993', 9007199254740992],
        ['number', 'eq', 9223372036854775807n, 2 ** 63],
        ['string', 'eq', 7, '7'],
        ['string', 'eq', 'abc', 'abc'],
        ['boolean', 'eq', 'TRUE', true],
        ['boolean', 'eq', 'false', false],
        ['boolean', 'ne', false, false],
        [DATE, 'eq', '2024-01-01', '2024-01-01'],
        [DATE, 'eq', '0099-01-01', '0099-01-01'],
        [DATE, 'in', ['2024-01-01', '2024-02-29'], ['2024-01-01', '2024-02-29']],
        [DATE, 'gte', '2024-01-01', '2024-01-01'],
        [DATE_TIME, 'gte', '2026-12-10T08:00:00+02:00', '2026-12-10T06:00:00.000Z'],
        [DATE_TIME, 'lt', new Date('2026-12-10T06:00:00.000Z'), '2026-12-10T06:00:00.000Z'],
        [DATE_TIME, 'eq', '2026-12-01 15:30:00.123456', '2026-12-01T15:30:00.123456Z'],
        [DATE_TIME, 'gt', '2026-12-01T17:30:00.1234567+02:00', '2026-12-01T15:30:00.1234567Z'],
        [DATE_TIME, 'in', ['2024-01-02T00:00:00Z', null], ['2024-01-02T00:00:00.000Z', null]],
        ['date', 'gte', '2026-12-10T08:00:00+02:00', new Date('2026-12-10T06:00:00.000Z')],
        ['date', 'eq', '2026-12-10 06:00:00', new Date('2026-12-10T06:00:00.000Z')],
        ['date', 'eq', '2024-01-01', new Date('2024-01-01T00:00:00.000Z')],
        ['date', 'eq', '2026-12-01T15:30:00.123000Z', new Date('2026-12-01T15:30:00.123Z')],
        ['date', 'lt', new Date('2026-12-10T06:00:00.000Z'), new Date('2026-12-10T06:00:00.000Z')],
        ['date', 'in', ['2024-01-01', null], [new Date('2024-01-01T00:00:00.000Z'), null]],
        [UUID_TYPE, 'eq', '{3F2A5C1E-8B7D-4E2F-9A1B-0C3D5E7F9A2B}', UUID],
        [UUID_TYPE, 'eq', '3f2a5c1e8b7d4e2f9a1b0c3d5e7f9a2b', UUID],
        [UUID_TYPE, 'eq', null, null],
        [UUID_TYPE, 'ne', undefined, undefined],
        [UUID_TYPE, 'in', [UUID.toUpperCase(), null], [UUID, null]],
        ['integer', 'nin', ['1', null, 2], [1, null, 2]],
        [{ type: 'string', enum: ['active', 'inactive'] }, 'eq', 'ACTIVE', 'active'],
        [{ type: 'string', enum: ['active'] }, 'eq', 'active', 'active', { caseSensitive: true }],
        [{ type: 'string', enum: ['1', '2'] }, 'eq', 1, '1'],
        [{ type: 'number', enum: [1.5, 2] }, 'eq', '1.5', 1.5],
        [{ type: 'integer', enum: [1, 2] }, 'eq', '2', 2],
        [{ type: 'integer', enum: [1, 2] }, 'gt', 1, 1],
        ['json', 'eq', '7', 7],
        ['json', 'eq', '"7"', '7'],
        ['json', 'eq', 'John', 'John'],
        ['json', 'eq', '007', '007'],
        ['json', 'eq', 'true', true],
        ['json', 'eq', 'null', null],
        ['json', 'eq', '', ''],
        ['json', 'eq', 7, 7],
        ['json', 'eq', 7n, 7],
        ['json', 'in', ['1', 'a', null], [1, 'a', null]],
        [UUID_TYPE, 'startsWith', '3f2a', '3f2a'],
        ['string', 'contains', 'x', 'x'],
        [{ type: 'string', enum: ['active'] }, 'regex', '^act', '^act'],
        ['integer', 'mod', [2, 0], [2, 0]],
        ['json', 'size', 1, 1],
        ['json', 'elemMatch', {}, {}],
        ['date', 'exists', true, true],
        ['string', 'unknownOperator', 1, 1],
        ['bigint', 'eq', '9007199254740993', 9007199254740993n],
        ['bigint', 'eq', '-0042', -42n],
        ['bigint', 'eq', '+5', 5n],
        ['bigint', 'gt', 12, 12n],
        ['bigint', 'lte', 9223372036854775807n, 9223372036854775807n],
        ['bigint', 'gte', '-9223372036854775808', -9223372036854775808n],
        ['bigint', 'in', ['1', null, '9223372036854775807'], [1n, null, 9223372036854775807n]],
        ['bigint', 'eq', null, null],
        ['bigint', 'exists', true, true],
        ['integer', 'eq', 7n, 7],
        ['number', 'eq', -7n, -7],
        ['string', 'eq', 12n, '12'],
        ['json', 'eq', '7', '7', { native: true }],
        ['json', 'eq', '"7"', '"7"', { native: true }],
        ['json', 'in', ['1', 2], ['1', 2], { native: true }],
    ];

    it.each(casts)('should cast %o %s %o', (type, operator, value, expected, options) => {
        expect(castFilterValue(type, operator, value, options)).toEqual({ success: true, data: expected });
    });

    it('should cast a date to a Date and keep a given Date', () => {
        const input = new Date('2026-12-10T06:00:00.000Z');
        const kept = castFilterValue('date', 'eq', input);
        const read = castFilterValue('date', 'eq', '2026-12-10T06:00:00Z');

        expect(kept).toEqual({ success: true, data: input });
        expect(kept.success && kept.data).toBe(input);
        expect(read.success && read.data).toBeInstanceOf(Date);

        const early = castFilterValue('date', 'eq', '0099-06-01T10:00:00Z');

        expect(early.success && (early.data as Date).toISOString()).toBe('0099-06-01T10:00:00.000Z');
    });

    const refusals : Row[] = [
        ['integer', 'eq', '1.5', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['integer', 'eq', 'abc', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['integer', 'eq', '9007199254740993', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['integer', 'eq', 1e20, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['number', 'eq', '0x10', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['number', 'eq', true, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['boolean', 'eq', 'yes', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['boolean', 'eq', 1, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['integer', 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['number', 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['boolean', 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE, 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE, 'eq', '2024-02-30', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE, 'eq', '2024-01-01T00:00:00Z', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE, 'eq', new Date('2024-01-01T00:00:00Z'), ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE, 'eq', 1765353600000, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE_TIME, 'eq', 'yesterday', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE_TIME, 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE_TIME, 'eq', '2024-01-01', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE_TIME, 'eq', 1765353600000, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE_TIME, 'eq', new Date(NaN), ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', 'yesterday', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', '2024-02-30', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', '2026-12-01T15:30:00.123456Z', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', 1765353600000, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', new Date(NaN), ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'in', ['2024-01-01', 'x'], ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [UUID_TYPE, 'in', [UUID, ''], ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [UUID_TYPE, 'eq', 'not-a-uuid', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [UUID_TYPE, 'in', [UUID, 'x'], ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [{ type: 'string', enum: ['a'] }, 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['string', 'eq', { a: 1 }, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [{ type: 'string', enum: ['active'] }, 'eq', 'ACTIVE', ErrorCode.FILTER_VALUE_TYPE_INVALID, { caseSensitive: true }],
        [{ type: 'string', enum: ['active'] }, 'eq', 'other', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [{ type: 'integer', enum: [1, 2] }, 'eq', '3', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [{ type: 'number', enum: [1.5] }, 'eq', 'x', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['json', 'eq', '{"a":1}', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['json', 'eq', '[1]', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['json', 'eq', '{"__proto__":{"x":1}}', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['json', 'eq', 'NaN', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['json', 'eq', 'Infinity', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['json', 'eq', 'undefined', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['json', 'eq', { a: 1 }, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['json', 'eq', 9007199254740993n, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [DATE, 'eq', '0099-02-30', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['json', 'in', ['1', '[2]'], ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['integer', 'startsWith', '1', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['date', 'regex', '^2026', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        [DATE, 'startsWith', '2026', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        [DATE_TIME, 'regex', '^2026', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        [{ type: 'integer', enum: [1] }, 'startsWith', '1', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        [{ type: 'number', enum: [1] }, 'regex', '^1', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        [{ type: 'integer', enum: [1] }, 'mod', [2, 0], ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['json', 'contains', 'x', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['boolean', 'gt', true, ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['json', 'lte', 1, ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['string', 'mod', [2, 0], ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['string', 'size', 1, ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        [UUID_TYPE, 'elemMatch', {}, ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['integer', 'startsWith', null, ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['bigint', 'eq', '1.5', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'eq', '1e3', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'eq', '0x10', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'eq', '9223372036854775808', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'eq', '-9223372036854775809', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'eq', Number.MAX_SAFE_INTEGER + 2, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'eq', 1.5, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'eq', true, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'in', ['1', 'x'], ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['bigint', 'mod', [2, 0], ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['bigint', 'startsWith', '1', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['integer', 'eq', 9007199254740993n, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['number', 'eq', 10n ** 400n, ErrorCode.FILTER_VALUE_TYPE_INVALID],
    ];

    it.each(refusals)('should refuse %o %s %o', (type, operator, value, code, options) => {
        expect(castFilterValue(type, operator, value, options)).toEqual({ success: false, error: { code } });
    });
});

describe('src/schema/field-type (castFilterValue, strict)', () => {
    const STRICT = { native: true, strict: true };

    const converting : [FieldType, string, unknown][] = [
        ['boolean', 'eq', 'true'],
        ['number', 'eq', '5'],
        ['number', 'eq', 5n],
        ['integer', 'gt', '5'],
        ['bigint', 'eq', '5'],
        ['string', 'eq', 5],
        ['string', 'eq', true],
        ['string', 'eq', 5n],
        [UUID_TYPE, 'eq', UUID.toUpperCase()],
        [UUID_TYPE, 'eq', `{${UUID}}`],
        [UUID_TYPE, 'eq', UUID.replaceAll('-', '')],
        [{ type: 'string', enum: ['active'] }, 'eq', 'ACTIVE'],
        [{ type: 'string', enum: ['1'] }, 'eq', 1],
        [{ type: 'integer', enum: [1, 2] }, 'eq', '1'],
        ['boolean', 'in', [true, 'false']],
    ];

    it.each(converting)('should refuse %o %s %o, which the type would convert', (type, operator, value) => {
        expect(castFilterValue(type, operator, value, STRICT))
            .toEqual({ success: false, error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID } });
        expect(castFilterValue(type, operator, value, { native: true }).success).toBe(true);
    });

    const kept : [FieldType, string, unknown, unknown][] = [
        ['boolean', 'eq', true, true],
        ['integer', 'in', [1, null], [1, null]],
        ['string', 'ne', null, null],
        [UUID_TYPE, 'eq', UUID, UUID],
        [{ type: 'string', enum: ['active'] }, 'eq', 'active', 'active'],
        ['bigint', 'eq', 5n, 5n],
        // a document read from JSON holds an integer as a number.
        ['bigint', 'eq', 5, 5n],
        // a JSON document holds a date as a string only.
        ['date', 'eq', '2024-01-01', new Date('2024-01-01T00:00:00.000Z')],
        [DATE_TIME, 'eq', '2024-01-02T00:00:00Z', '2024-01-02T00:00:00.000Z'],
        [DATE, 'eq', '2024-01-01', '2024-01-01'],
        ['json', 'eq', '7', '7'],
        ['string', 'contains', 'x', 'x'],
    ];

    it.each(kept)('should keep %o %s %o', (type, operator, value, expected) => {
        expect(castFilterValue(type, operator, value, STRICT)).toEqual({ success: true, data: expected });
    });
});

describe('src/schema/field-type (readsFilterValueAsText)', () => {
    it('should read every declared type as text', () => {
        expect(readsFilterValueAsText('string')).toBe(true);
        expect(readsFilterValueAsText('integer')).toBe(true);
        expect(readsFilterValueAsText('bigint')).toBe(true);
        expect(readsFilterValueAsText({ type: 'string', enum: ['a'] })).toBe(true);
        expect(readsFilterValueAsText('json')).toBe(true);
        expect(readsFilterValueAsText(undefined)).toBe(false);
    });
});

describe('src/schema/field-type (definition)', () => {
    it('should pick the longest covering wildcard entry', () => {
        const types = { 'a.*': { type: 'string' }, 'a.b.*': { type: 'integer' } } as const;

        expect(findFieldType(types, 'a.b.c')).toEqual({ type: 'integer' });
        expect(findFieldType(types, 'a.c')).toEqual({ type: 'string' });
        expect(findFieldType({ 'a.b.*': types['a.b.*'], 'a.*': types['a.*'] }, 'a.b.c')).toEqual({ type: 'integer' });
    });

    it('should refuse a reserved key segment', () => {
        for (const key of ['__proto__', 'constructor', 'a.prototype', 'a.__proto__.b']) {
            const types = JSON.parse(`{ "${key}": "string" }`);

            expect(() => defineSchema({ types })).toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID }));
        }
    });
});

describe('src/schema/field-type (toSafeInteger)', () => {
    it.each([
        [10, 10],
        ['10', 10],
        ['-3', -3],
        ['10.0', 10],
        ['1e1', 10],
        [10n, 10],
    ])('should read %s', (value, expected) => {
        expect(toSafeInteger(value)).toEqual({ success: true, data: expected });
    });

    it.each([
        1.5,
        '1.5',
        '5abc',
        ' 5',
        '',
        '99999999999999999999',
        NaN,
        true,
        null,
        undefined,
        ['5'],
    ])('should refuse %j', (value) => {
        expect(toSafeInteger(value)).toEqual({
            success: false,
            error: { code: ErrorCode.FILTER_VALUE_TYPE_INVALID },
        });
    });
});
