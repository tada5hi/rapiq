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
} from '../../../src';
import { findFieldType } from '../../../src/schema/field-type/module';
import type { FieldType } from '../../../src';

const UUID = '3f2a5c1e-8b7d-4e2f-9a1b-0c3d5e7f9a2b';

type Row = [FieldType, string, unknown, unknown, { caseSensitive?: boolean }?];

describe('src/schema/field-type (castFilterValue)', () => {
    const casts : Row[] = [
        ['integer', 'eq', '007', 7],
        ['integer', 'eq', 12, 12],
        ['string', 'eq', '', ''],
        [{ enum: ['', 'a'] }, 'eq', '', ''],
        ['json', 'eq', '', ''],
        ['number', 'eq', '1.5', 1.5],
        ['number', 'lt', '-2e3', -2000],
        ['string', 'eq', 7, '7'],
        ['string', 'eq', 'abc', 'abc'],
        ['boolean', 'eq', 'TRUE', true],
        ['boolean', 'eq', 'false', false],
        ['boolean', 'ne', false, false],
        ['date', 'gte', '2026-12-10T08:00:00+02:00', '2026-12-10T06:00:00.000Z'],
        ['date', 'lt', new Date('2026-12-10T06:00:00.000Z'), '2026-12-10T06:00:00.000Z'],
        ['date', 'eq', '2024-01-01', '2024-01-01'],
        ['date', 'eq', '2026-12-01 15:30:00.123456', '2026-12-01T15:30:00.123456Z'],
        ['date', 'gt', '2026-12-01T17:30:00.1234567+02:00', '2026-12-01T15:30:00.1234567Z'],
        ['date', 'in', ['2024-01-01', '2024-01-02T00:00:00Z'], ['2024-01-01', '2024-01-02T00:00:00.000Z']],
        ['uuid', 'eq', '{3F2A5C1E-8B7D-4E2F-9A1B-0C3D5E7F9A2B}', UUID],
        ['uuid', 'eq', '3f2a5c1e8b7d4e2f9a1b0c3d5e7f9a2b', UUID],
        ['uuid', 'eq', null, null],
        ['uuid', 'ne', undefined, undefined],
        ['uuid', 'in', [UUID.toUpperCase(), null], [UUID, null]],
        ['integer', 'nin', ['1', null, 2], [1, null, 2]],
        [{ enum: ['active', 'inactive'] }, 'eq', 'ACTIVE', 'active'],
        [{ enum: ['active'] }, 'eq', 'active', 'active', { caseSensitive: true }],
        [{ enum: [1, 2] }, 'eq', '2', 2],
        [{ enum: ['1', 1] }, 'eq', 1, 1, { caseSensitive: true }],
        [{ enum: [1, '1'] }, 'eq', '1', '1'],
        ['json', 'eq', { a: 1 }, { a: 1 }],
        ['uuid', 'startsWith', '3f2a', '3f2a'],
        ['string', 'contains', 'x', 'x'],
        [{ enum: ['active'] }, 'regex', '^act', '^act'],
        ['integer', 'mod', [2, 0], [2, 0]],
        ['json', 'size', 1, 1],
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
    ];

    it.each(casts)('should cast %o %s %o', (type, operator, value, expected, options) => {
        expect(castFilterValue(type, operator, value, options)).toEqual({ success: true, value: expected });
    });

    const refusals : Row[] = [
        ['integer', 'eq', '1.5', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['integer', 'eq', 'abc', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['number', 'eq', '9007199254740993', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['number', 'eq', '0x10', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['number', 'eq', true, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['boolean', 'eq', 'yes', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['boolean', 'eq', 1, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', 'yesterday', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['integer', 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['number', 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['boolean', 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['uuid', 'in', [UUID, ''], ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [{ enum: ['a'] }, 'eq', '', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', '2024-02-30', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['date', 'eq', 1765353600000, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['uuid', 'eq', 'not-a-uuid', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['uuid', 'in', [UUID, 'x'], ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['string', 'eq', { a: 1 }, ErrorCode.FILTER_VALUE_TYPE_INVALID],
        [{ enum: ['active'] }, 'eq', 'ACTIVE', ErrorCode.FILTER_VALUE_TYPE_INVALID, { caseSensitive: true }],
        [{ enum: ['active'] }, 'eq', 'other', ErrorCode.FILTER_VALUE_TYPE_INVALID],
        ['integer', 'startsWith', '1', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['date', 'regex', '^2026', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['json', 'contains', 'x', ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['boolean', 'gt', true, ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['json', 'lte', 1, ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['string', 'mod', [2, 0], ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['string', 'size', 1, ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
        ['uuid', 'elemMatch', {}, ErrorCode.FILTER_OPERATOR_TYPE_INVALID],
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
        expect(castFilterValue(type, operator, value, options)).toEqual({ success: false, code });
    });
});

describe('src/schema/field-type (readsFilterValueAsText)', () => {
    it('should read every declared type but json as text', () => {
        expect(readsFilterValueAsText('string')).toBe(true);
        expect(readsFilterValueAsText('integer')).toBe(true);
        expect(readsFilterValueAsText('bigint')).toBe(true);
        expect(readsFilterValueAsText({ enum: ['a'] })).toBe(true);
        expect(readsFilterValueAsText('json')).toBe(false);
        expect(readsFilterValueAsText(undefined)).toBe(false);
    });
});

describe('src/schema/field-type (definition)', () => {
    it('should pick the longest covering wildcard entry', () => {
        const types : Record<string, FieldType> = { 'a.*': 'string', 'a.b.*': 'integer' };

        expect(findFieldType(types, 'a.b.c')).toBe('integer');
        expect(findFieldType(types, 'a.c')).toBe('string');
        expect(findFieldType({ 'a.b.*': 'integer', 'a.*': 'string' }, 'a.b.c')).toBe('integer');
    });

    it('should refuse a reserved key segment', () => {
        for (const key of ['__proto__', 'constructor', 'a.prototype', 'a.__proto__.b']) {
            const types = JSON.parse(`{ "${key}": "string" }`);

            expect(() => defineSchema({ types })).toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID }));
        }
    });
});
