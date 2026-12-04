/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    MergeError,
    Query,
    eq,
    hasFieldConditions,
    pruneFieldsByRelations,
} from '../../../src';
import type { ICondition, IField } from '../../../src';

function names(fields: { value: { name: string }[] }) : string[] {
    return fields.value.map((field) => field.name);
}

describe('src/parameter/fields/*.ts', () => {
    describe('without allow-list and defaults', () => {
        it('should return explicate selection as-is', () => {
            const fields = new Fields([
                new Field('id'),
                new Field('name'),
            ]);

            const output = fields.execute({ default: [], allowed: [] });

            expect(names(output)).toEqual(['id', 'name']);
        });

        it('should return include selection when no explicates given', () => {
            const fields = new Fields([
                new Field('id', FieldOperator.INCLUDE),
                new Field('name', FieldOperator.INCLUDE),
            ]);

            const output = fields.execute({ default: [], allowed: [] });

            expect(names(output)).toEqual(['id', 'name']);
        });

        it('should prefer explicates over includes', () => {
            const fields = new Fields([
                new Field('id'),
                new Field('name', FieldOperator.INCLUDE),
            ]);

            const output = fields.execute({ default: [], allowed: [] });

            expect(names(output)).toEqual(['id']);
        });

        it('should deduplicate', () => {
            const fields = new Fields([
                new Field('id'),
                new Field('id'),
            ]);

            const output = fields.execute({ default: [], allowed: [] });

            expect(names(output)).toEqual(['id']);
        });
    });

    describe('with allow-list / defaults', () => {
        it('should keep an explicate that is allowed', () => {
            const fields = new Fields([new Field('id')]);

            const output = fields.execute({ default: [], allowed: ['id', 'name', 'email'] });

            expect(names(output)).toEqual(['id']);
        });

        it('should fall back to defaults when no valid selection is given', () => {
            const fields = new Fields([]);

            const output = fields.execute({ default: ['id', 'name'], allowed: ['email'] });

            expect(names(output)).toEqual(['id', 'name']);
        });

        it('should fall back to the allowed set when defaults are empty and nothing valid is requested', () => {
            const fields = new Fields([new Field('secret')]);

            const output = fields.execute({ default: [], allowed: ['id', 'name'] });

            expect(names(output)).toEqual(['id', 'name']);
        });

        it('should extend the default selection with an allowed include', () => {
            const fields = new Fields([new Field('email', FieldOperator.INCLUDE)]);

            const output = fields.execute({ default: ['id', 'name'], allowed: ['email'] });

            expect(names(output)).toEqual(['id', 'name', 'email']);
        });

        it('should drop an include that is neither allowed nor default', () => {
            const fields = new Fields([new Field('secret', FieldOperator.INCLUDE)]);

            const output = fields.execute({ default: ['id', 'name'], allowed: ['email'] });

            expect(names(output)).toEqual(['id', 'name']);
        });

        it('should remove excluded fields from the default selection', () => {
            const fields = new Fields([new Field('email', FieldOperator.EXCLUDE)]);

            const output = fields.execute({ default: ['id', 'name', 'email'], allowed: [] });

            expect(names(output)).toEqual(['id', 'name']);
        });

        it('should keep an explicate over the defaults', () => {
            const fields = new Fields([new Field('id')]);

            const output = fields.execute({ default: ['name', 'email'], allowed: ['id'] });

            expect(names(output)).toEqual(['id']);
        });
    });

    describe('hasFieldConditions', () => {
        it('should detect a gated field on a fields node and a query', () => {
            const gated = new Fields([
                new Field('id'),
                new Field('secret', undefined, eq('visible', true)),
            ]);
            const plain = new Fields([new Field('id')]);

            expect(hasFieldConditions(gated)).toBe(true);
            expect(hasFieldConditions(plain)).toBe(false);
            expect(hasFieldConditions(new Query({ fields: gated }))).toBe(true);
            expect(hasFieldConditions(new Query({ fields: plain }))).toBe(false);
            expect(hasFieldConditions(new Query({}))).toBe(false);
        });

        it('should survive the projection resolver and relation pruning helpers', () => {
            const gated = new Fields([
                new Field('secret', undefined, eq('visible', true)),
            ]);

            expect(hasFieldConditions(
                gated.execute({ default: [], allowed: ['secret'] }),
            )).toBe(true);
        });
    });

    describe('value gate', () => {
        // an IField implemented before valueGate existed carries the value
        // gate as `condition` only.
        function legacyField(name: string, condition: ICondition) : IField {
            const field : IField = {
                name,
                operator: undefined,
                condition,
                accept: (visitor) => visitor.visitField(field as Field),
            };

            return field;
        }

        it('should read the deprecated condition as the value gate', () => {
            const condition = eq('visible', true);
            const gated = new Field('secret', undefined, condition);
            const plain = new Field('id');

            expect(gated.valueGate).toBe(condition);
            expect(gated.condition).toBe(gated.valueGate);
            expect(plain.condition).toBe(plain.valueGate);
            expect(plain.valueGate).toBeUndefined();
        });

        it('should honour a field carrying only the deprecated condition', () => {
            const condition = eq('visible', true);
            const legacy = new Fields([legacyField('secret', condition)]);

            expect(hasFieldConditions(legacy)).toBe(true);
            expect(() => new Fields([new Field('secret')]).merge(legacy)).toThrowError(MergeError);
            expect(legacy.execute({ default: [], allowed: ['secret'] }).value[0]!.valueGate).toBe(condition);
            expect(pruneFieldsByRelations(legacy, ['realm']).value[0]!.valueGate).toBe(condition);
        });
    });

    describe('execute with a name listed twice', () => {
        // the occurrences of one name collapse like a merge collision: the
        // first survives, and a later one may not discard a value gate.
        const run = (fields: Fields) => [
            fields.execute({ default: [], allowed: ['secret'] }),
            fields.execute({ default: [], allowed: [] }),
        ];

        it('should keep the value gate of the first occurrence', () => {
            const condition = eq('realm_id', 'a');

            for (const fields of [
                new Fields([new Field('secret', undefined, condition), new Field('secret')]),
                new Fields([new Field('secret', undefined, condition), new Field('secret', FieldOperator.INCLUDE, condition)]),
            ]) {
                for (const output of run(fields)) {
                    expect(names(output)).toEqual(['secret']);
                    expect(output.value[0]!.valueGate).toBe(condition);
                }
            }
        });

        it('should refuse a later occurrence whose value gate would be discarded', () => {
            for (const fields of [
                new Fields([new Field('secret'), new Field('secret', undefined, eq('realm_id', 'a'))]),
                new Fields([
                    new Field('secret', undefined, eq('realm_id', 'a')),
                    new Field('secret', FieldOperator.INCLUDE, eq('realm_id', 'b')),
                ]),
            ]) {
                for (const options of [{ default: [], allowed: ['secret'] }, { default: [], allowed: [] }]) {
                    expect(() => fields.execute(options)).toThrow(expect.objectContaining({ code: ErrorCode.FIELDS_CONDITION_DISCARDED }));
                    expect(() => fields.execute(options)).toThrow(MergeError);
                }
            }
        });
    });

    describe('merge', () => {
        it('should refuse to discard a visibility gate on name collision', () => {
            const gated = new Fields([new Field('secret', undefined, eq('realm_id', 'a'))]);
            const ungated = new Fields([new Field('secret')]);

            try {
                ungated.merge(gated);
                expect.fail('should have thrown');
            } catch (e) {
                expect(e).toBeInstanceOf(MergeError);
                expect((e as MergeError).code).toBe(ErrorCode.FIELDS_CONDITION_DISCARDED);
            }
        });

        it('should refuse when both sides carry different gates on the same field', () => {
            const left = new Fields([new Field('secret', undefined, eq('realm_id', 'a'))]);
            const right = new Fields([new Field('secret', undefined, eq('realm_id', 'b'))]);

            expect(() => left.merge(right)).toThrowError(MergeError);
        });

        it('should keep a receiver-side gate when the other side is ungated', () => {
            const condition = eq('realm_id', 'a');
            const gated = new Fields([new Field('secret', undefined, condition)]);
            const ungated = new Fields([new Field('secret'), new Field('id')]);

            const output = gated.merge(ungated);

            expect(names(output)).toEqual(['secret', 'id']);
            expect(output.value[0].condition).toBe(condition);
        });

        it('should tolerate the identical gate instance on both sides', () => {
            const condition = eq('realm_id', 'a');
            const left = new Fields([new Field('secret', undefined, condition)]);
            const right = new Fields([new Field('secret', undefined, condition)]);

            const output = left.merge(right);

            expect(names(output)).toEqual(['secret']);
            expect(output.value[0].condition).toBe(condition);
        });
    });
});
