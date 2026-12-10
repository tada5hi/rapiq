/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode, SchemaError, isFieldTypeNarrowing } from '../../../src';

describe('src/schema/field-type (narrowing)', () => {
    it('should accept the same type', () => {
        for (const type of ['string', 'number', 'integer', 'boolean', 'date', 'uuid', 'json'] as const) {
            expect(isFieldTypeNarrowing(type, type)).toBeTruthy();
        }
    });

    it('should accept a text type narrowing a string column', () => {
        expect(isFieldTypeNarrowing('uuid', 'string')).toBeTruthy();
        expect(isFieldTypeNarrowing('date', 'string')).toBeTruthy();
        expect(isFieldTypeNarrowing({ enum: ['a', 'b'] }, 'string')).toBeTruthy();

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
        const error = SchemaError.fieldTypeMismatch([{
            key: 'age', 
            type: 'string', 
            column: { enum: ['a', 'b'] }, 
        }]);

        expect(error).toBeInstanceOf(SchemaError);
        expect(error.code).toEqual(ErrorCode.KEY_INVALID);
        expect(error.message).toEqual(
            'The type declared for age is invalid: string does not narrow the column type enum(a, b).',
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

        expect(error.message).toEqual(
            'The type declared for age, name is invalid: ' +
            'age: string does not narrow the column type integer; ' +
            'name: boolean does not narrow the column type string.',
        );
    });
});
