/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode, SchemaError, collectFieldTypeMismatches } from '../../../src';
import { isFieldTypeNarrowing } from '../../../src/schema/field-type/module';

describe('src/schema/field-type (narrowing)', () => {
    it('should accept the same type', () => {
        for (const type of ['string', 'number', 'integer', 'bigint', 'boolean', 'date', 'uuid', 'json'] as const) {
            expect(isFieldTypeNarrowing(type, type)).toBeTruthy();
        }
    });

    it('should accept a text type narrowing a string column', () => {
        expect(isFieldTypeNarrowing('uuid', 'string')).toBeTruthy();
        expect(isFieldTypeNarrowing({ enum: ['a', 'b'] }, 'string')).toBeTruthy();

        // equality against stored text never matches a date operand
        // spelled differently: a date needs a date column.
        expect(isFieldTypeNarrowing('date', 'string')).toBeFalsy();

        expect(isFieldTypeNarrowing({ enum: ['a', 1] }, 'string')).toBeFalsy();
        expect(isFieldTypeNarrowing('integer', 'string')).toBeFalsy();
        expect(isFieldTypeNarrowing('json', 'string')).toBeFalsy();
    });

    it('should accept an integer or a numeric enum narrowing a number column', () => {
        expect(isFieldTypeNarrowing('integer', 'number')).toBeTruthy();
        expect(isFieldTypeNarrowing({ enum: [1.5, 2] }, 'number')).toBeTruthy();
        expect(isFieldTypeNarrowing({ enum: [1, 2] }, 'integer')).toBeTruthy();

        expect(isFieldTypeNarrowing({ enum: [1.5] }, 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing({ enum: ['1'] }, 'number')).toBeFalsy();
    });

    it('should accept an integer or an integer enum narrowing a bigint column', () => {
        expect(isFieldTypeNarrowing('integer', 'bigint')).toBeTruthy();
        expect(isFieldTypeNarrowing({ enum: [1, 2] }, 'bigint')).toBeTruthy();

        expect(isFieldTypeNarrowing({ enum: [1.5] }, 'bigint')).toBeFalsy();
        expect(isFieldTypeNarrowing('number', 'bigint')).toBeFalsy();
        expect(isFieldTypeNarrowing('string', 'bigint')).toBeFalsy();
        expect(isFieldTypeNarrowing('bigint', 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing('bigint', 'number')).toBeFalsy();
        expect(isFieldTypeNarrowing('bigint', 'string')).toBeFalsy();
    });

    it('should refuse a type widening or contradicting the column', () => {
        expect(isFieldTypeNarrowing('number', 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing('string', 'uuid')).toBeFalsy();
        expect(isFieldTypeNarrowing('string', 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing('string', { enum: ['a'] })).toBeFalsy();
        expect(isFieldTypeNarrowing('boolean', 'integer')).toBeFalsy();
        expect(isFieldTypeNarrowing('date', 'json')).toBeFalsy();
    });

    it('should accept an enum declaring a subset of the column enum', () => {
        expect(isFieldTypeNarrowing({ enum: ['a'] }, { enum: ['a', 'b'] })).toBeTruthy();
        expect(isFieldTypeNarrowing({ enum: [1] }, { enum: [1, 2] })).toBeTruthy();

        expect(isFieldTypeNarrowing({ enum: ['a', 'c'] }, { enum: ['a', 'b'] })).toBeFalsy();
    });

    it('should compare enum members by value and kind', () => {
        expect(isFieldTypeNarrowing({ enum: ['1'] }, { enum: [1, 2] })).toBeFalsy();
        expect(isFieldTypeNarrowing({ enum: [1] }, { enum: ['1', '2'] })).toBeFalsy();
    });

    it('should name key, declared and column type in the mismatch error', () => {
        const mismatches = [{
            key: 'age',
            type: 'string' as const,
            column: { enum: ['a', 'b'] },
        }];
        const error = SchemaError.fieldTypeMismatch(mismatches);

        expect(error).toBeInstanceOf(SchemaError);
        expect(error.code).toEqual(ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH);
        expect(error.mismatches).toEqual(mismatches);
        expect(error.message).toEqual(
            'The declared field types contradict their columns: ' +
            'age: string does not narrow the column type enum(a, b).',
        );
    });

    it('should name every key in one mismatch error', () => {
        const error = SchemaError.fieldTypeMismatch([
            {
                key: 'age',
                type: 'string',
                column: 'integer',
            },
            {
                key: 'name',
                type: 'boolean',
                column: 'string',
            },
        ]);

        expect(error.mismatches!.map((item) => item.key)).toEqual(['age', 'name']);
        expect(error.message).toEqual(
            'The declared field types contradict their columns: ' +
            'age: string does not narrow the column type integer; ' +
            'name: boolean does not narrow the column type string.',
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
                type: 'integer',
                column: 'string',
            },
            {
                key: 'age',
                type: 'string',
                column: 'integer',
            },
        ]);
    });

    it('should refuse date on a string column', () => {
        expect(collectFieldTypeMismatches({ name: 'date' }, columnOf)).toEqual([
            {
                key: 'name',
                type: 'date',
                column: 'string',
            },
        ]);
    });

    it('should accept json on a filters arrays entry held in a string column', () => {
        expect(collectFieldTypeMismatches({ lines: 'json' }, columnOf, ['lines'])).toEqual([]);
        expect(collectFieldTypeMismatches({ lines: 'json' }, columnOf)).toEqual([
            {
                key: 'lines',
                type: 'json',
                column: 'string',
            },
        ]);
    });

    it('should collect nothing without types', () => {
        expect(collectFieldTypeMismatches(undefined, columnOf)).toEqual([]);
    });
});
