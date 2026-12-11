/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    SchemaError,
    collectFieldTypeMismatches,
    normalizeFieldType,
    stringifyFieldType,
} from '../../../src';
import { isFieldTypeNarrowing } from '../../../src/schema/field-type/module';

const STRING_DATE = { type: 'string', format: 'date' } as const;
const DATE_TIME = { type: 'string', format: 'date-time' } as const;
const UUID = { type: 'string', format: 'uuid' } as const;

describe('src/schema/field-type (narrowing)', () => {
    it('should accept the same type', () => {
        for (const type of ['string', 'number', 'integer', 'bigint', 'boolean', 'date', 'json'] as const) {
            expect(isFieldTypeNarrowing(type, type)).toBeTruthy();
            expect(isFieldTypeNarrowing(normalizeFieldType(type), type)).toBeTruthy();
        }

        for (const type of [STRING_DATE, DATE_TIME, UUID]) {
            expect(isFieldTypeNarrowing({ ...type }, type)).toBeTruthy();
        }

        expect(isFieldTypeNarrowing({ type: 'string', enum: ['a', 'b'] }, { type: 'string', enum: ['a', 'b'] })).toBeTruthy();
    });

    it('should accept a uuid or a string enum narrowing a plain string column', () => {
        expect(isFieldTypeNarrowing(UUID, 'string')).toBeTruthy();
        expect(isFieldTypeNarrowing({ type: 'string', enum: ['a', 'b'] }, 'string')).toBeTruthy();

        // equality against stored text never matches a date operand
        // spelled differently: a date needs a date column.
        expect(isFieldTypeNarrowing(STRING_DATE, 'string')).toBeFalsy();
        expect(isFieldTypeNarrowing(DATE_TIME, 'string')).toBeFalsy();
        expect(isFieldTypeNarrowing('date', 'string')).toBeFalsy();

        expect(isFieldTypeNarrowing('integer', 'string')).toBeFalsy();
        expect(isFieldTypeNarrowing('json', 'string')).toBeFalsy();
        expect(isFieldTypeNarrowing({ type: 'integer', enum: [1] }, 'string')).toBeFalsy();
    });

    it('should accept an integer or a numeric enum narrowing a number column', () => {
        expect(isFieldTypeNarrowing('integer', 'number')).toBeTruthy();
        expect(isFieldTypeNarrowing({ type: 'number', enum: [1.5, 2] }, 'number')).toBeTruthy();
        expect(isFieldTypeNarrowing({ type: 'integer', enum: [1, 2] }, 'number')).toBeTruthy();
        expect(isFieldTypeNarrowing({ type: 'integer', enum: [1, 2] }, 'integer')).toBeTruthy();

        expect(isFieldTypeNarrowing({ type: 'number', enum: [1, 2] }, 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing({ type: 'string', enum: ['1'] }, 'number')).toBeFalsy();
    });

    it('should accept an integer or an integer enum narrowing a bigint column', () => {
        expect(isFieldTypeNarrowing('integer', 'bigint')).toBeTruthy();
        expect(isFieldTypeNarrowing({ type: 'integer', enum: [1, 2] }, 'bigint')).toBeTruthy();

        expect(isFieldTypeNarrowing({ type: 'number', enum: [1.5] }, 'bigint')).toBeFalsy();
        expect(isFieldTypeNarrowing('number', 'bigint')).toBeFalsy();
        expect(isFieldTypeNarrowing('string', 'bigint')).toBeFalsy();
        expect(isFieldTypeNarrowing('bigint', 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing('bigint', 'number')).toBeFalsy();
        expect(isFieldTypeNarrowing('bigint', 'string')).toBeFalsy();
    });

    it('should accept a date string narrowing a date column and date-time both ways', () => {
        expect(isFieldTypeNarrowing(STRING_DATE, 'date')).toBeTruthy();
        expect(isFieldTypeNarrowing(DATE_TIME, 'date')).toBeTruthy();
        expect(isFieldTypeNarrowing('date', DATE_TIME)).toBeTruthy();

        expect(isFieldTypeNarrowing('date', STRING_DATE)).toBeFalsy();
        expect(isFieldTypeNarrowing(STRING_DATE, DATE_TIME)).toBeFalsy();
        expect(isFieldTypeNarrowing(UUID, 'date')).toBeFalsy();
        expect(isFieldTypeNarrowing('string', 'date')).toBeFalsy();
    });

    it('should refuse a type widening or contradicting the column', () => {
        expect(isFieldTypeNarrowing('number', 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing('string', UUID)).toBeFalsy();
        expect(isFieldTypeNarrowing('string', 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing('string', { type: 'string', enum: ['a'] })).toBeFalsy();
        expect(isFieldTypeNarrowing({ type: 'string', enum: ['a'] }, UUID)).toBeFalsy();
        expect(isFieldTypeNarrowing('boolean', 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing('date', 'json')).toBeFalsy();
    });

    it('should accept an enum declaring a subset of the column enum of the same type', () => {
        expect(isFieldTypeNarrowing({ type: 'string', enum: ['a'] }, { type: 'string', enum: ['a', 'b'] })).toBeTruthy();
        expect(isFieldTypeNarrowing({ type: 'integer', enum: [1] }, { type: 'integer', enum: [1, 2] })).toBeTruthy();

        expect(isFieldTypeNarrowing({ type: 'string', enum: ['a', 'c'] }, { type: 'string', enum: ['a', 'b'] })).toBeFalsy();
        expect(isFieldTypeNarrowing({ type: 'string', enum: ['b', 'a'] }, { type: 'string', enum: ['a', 'b'] })).toBeTruthy();
        expect(isFieldTypeNarrowing({ type: 'number', enum: [1] }, { type: 'integer', enum: [1, 2] })).toBeFalsy();
        expect(isFieldTypeNarrowing({ type: 'string', enum: ['1'] }, { type: 'integer', enum: [1, 2] })).toBeFalsy();
    });

    it('should name key, declared and column type in the mismatch error', () => {
        const mismatches = [{
            key: 'age',
            type: { type: 'string' } as const,
            column: { type: 'string', enum: ['a', 'b'] } as { type: 'string', enum: [string, ...string[]] },
        }];
        const error = SchemaError.fieldTypeMismatch(mismatches);

        expect(error).toBeInstanceOf(SchemaError);
        expect(error.code).toEqual(ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH);
        expect(error.mismatches).toEqual(mismatches);
        expect(error.message).toEqual(
            'The declared field types contradict their columns: ' +
            "age: string does not narrow the column type { type: 'string', enum: ['a', 'b'] }.",
        );
    });

    it('should name every key in one mismatch error', () => {
        const error = SchemaError.fieldTypeMismatch([
            {
                key: 'age',
                type: { type: 'string' },
                column: { type: 'integer' },
            },
            {
                key: 'name',
                type: DATE_TIME,
                column: { type: 'string' },
            },
        ]);

        expect(error.mismatches!.map((item) => item.key)).toEqual(['age', 'name']);
        expect(error.message).toEqual(
            'The declared field types contradict their columns: ' +
            'age: string does not narrow the column type integer; ' +
            "name: { type: 'string', format: 'date-time' } does not narrow the column type string.",
        );
    });
});

describe('src/schema/field-type (collectFieldTypeMismatches)', () => {
    const columns : Record<string, 'string' | 'integer' | 'number'> = {
        name: 'string',
        lines: 'string',
        age: 'integer',
        score: 'number',
    };
    const columnOf = (key: string) => columns[key];

    it('should collect every declared type contradicting its column', () => {
        expect(collectFieldTypeMismatches({
            name: 'integer',
            age: 'string',
            score: 'integer',
            other: 'boolean',
        }, columnOf)).toEqual([
            {
                key: 'name',
                type: { type: 'integer' },
                column: { type: 'string' },
            },
            {
                key: 'age',
                type: { type: 'string' },
                column: { type: 'integer' },
            },
        ]);
    });

    it('should refuse a date on a string column', () => {
        expect(collectFieldTypeMismatches({ name: 'date', lines: STRING_DATE }, columnOf)).toEqual([
            {
                key: 'name',
                type: { type: 'date' },
                column: { type: 'string' },
            },
            {
                key: 'lines',
                type: STRING_DATE,
                column: { type: 'string' },
            },
        ]);
    });

    it('should accept json on a filters arrays entry held in a string column', () => {
        expect(collectFieldTypeMismatches({ lines: 'json' }, columnOf, ['lines'])).toEqual([]);
        expect(collectFieldTypeMismatches({ lines: 'json' }, columnOf)).toEqual([
            {
                key: 'lines',
                type: { type: 'json' },
                column: { type: 'string' },
            },
        ]);
        expect(collectFieldTypeMismatches({ lines: 'json' }, () => UUID, ['lines'])).toEqual([
            {
                key: 'lines',
                type: { type: 'json' },
                column: UUID,
            },
        ]);
    });

    it('should collect nothing without types', () => {
        expect(collectFieldTypeMismatches(undefined, columnOf)).toEqual([]);
    });
});

describe('src/schema/field-type (normalize, stringify)', () => {
    it('should normalize a short name and copy an object', () => {
        const input = { type: 'string', enum: ['a'] } as { type: 'string', enum: [string, ...string[]] };
        const output = normalizeFieldType(input);

        expect(normalizeFieldType('date')).toEqual({ type: 'date' });
        expect(output).toEqual(input);
        expect(output).not.toBe(input);
        expect((output as typeof input).enum).not.toBe(input.enum);
    });

    it('should print a short name or the object', () => {
        expect(stringifyFieldType('integer')).toEqual('integer');
        expect(stringifyFieldType({ type: 'integer' })).toEqual('integer');
        expect(stringifyFieldType({ type: 'string', format: 'date-time' })).toEqual("{ type: 'string', format: 'date-time' }");
        expect(stringifyFieldType({ type: 'integer', enum: [1, 2] })).toEqual("{ type: 'integer', enum: [1, 2] }");
    });
});
