/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Field,
    FieldOperator,
    Fields,
    eq,
} from '@rapiq/core';
import { stripFieldConditions } from '../../../src';

describe('src/fields/module.ts', () => {
    it('should keep each field and drop its conditions', () => {
        const fields = stripFieldConditions(new Fields([
            new Field('email', undefined, eq('age', 60)),
            new Field('age', FieldOperator.EXCLUDE),
        ]));

        expect(fields.value.map((field) => [field.name, field.operator, field.condition])).toEqual([
            ['email', undefined, undefined],
            ['age', FieldOperator.EXCLUDE, undefined],
        ]);
    });

    it('should keep an internal field internal', () => {
        const fields = stripFieldConditions(new Fields([new Field('realmId', undefined, undefined, undefined, true)]));

        expect(fields.value[0]!.internal).toBe(true);
    });

    it('should drop the condition and the name suffix condition of a single field', () => {
        const field = stripFieldConditions(new Field('attributes', undefined, eq('age', 60), eq('name', 'theme')));

        expect([field.name, field.operator, field.condition, field.nameSuffixCondition])
            .toEqual(['attributes', undefined, undefined, undefined]);
    });
});
