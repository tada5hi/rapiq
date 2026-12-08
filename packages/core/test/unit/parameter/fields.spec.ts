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
    ITSELF,
    MergeError,
    Query,
    eq,
    hasFieldConditions,
} from '../../../src';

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
        it('should detect a field with a condition on a fields node and a query', () => {
            const conditioned = new Fields([
                new Field('id'),
                new Field('secret', undefined, eq('visible', true)),
            ]);
            const plain = new Fields([new Field('id')]);

            expect(hasFieldConditions(conditioned)).toBe(true);
            expect(hasFieldConditions(plain)).toBe(false);
            expect(hasFieldConditions(new Query({ fields: conditioned }))).toBe(true);
            expect(hasFieldConditions(new Query({ fields: plain }))).toBe(false);
            expect(hasFieldConditions(new Query({}))).toBe(false);
        });

        it('should detect the name suffix condition of a whole-prefix read', () => {
            const restricted = new Fields([new Field('attributes', undefined, undefined, eq(ITSELF, 'department'))]);

            expect(hasFieldConditions(restricted)).toBe(true);
        });

        it('should detect an internal field', () => {
            const internal = new Fields([new Field('id'), new Field('realmId', undefined, undefined, undefined, true)]);

            expect(hasFieldConditions(internal)).toBe(true);
            expect(hasFieldConditions(internal.execute({ default: [], allowed: ['id', 'realmId'] }))).toBe(true);
        });

        it('should survive the projection resolver and relation pruning helpers', () => {
            const conditioned = new Fields([
                new Field('secret', undefined, eq('visible', true)),
            ]);

            expect(hasFieldConditions(
                conditioned.execute({ default: [], allowed: ['secret'] }),
            )).toBe(true);
        });
    });

    describe('execute with a name listed twice', () => {
        // the occurrences of one name collapse like a merge collision: the
        // first survives, and a later one may not discard a condition.
        const run = (fields: Fields) => [
            fields.execute({ default: [], allowed: ['secret'] }),
            fields.execute({ default: [], allowed: [] }),
        ];

        it('should keep the condition of the first occurrence', () => {
            const condition = eq('realm_id', 'a');

            for (const fields of [
                new Fields([new Field('secret', undefined, condition), new Field('secret')]),
                new Fields([new Field('secret', undefined, condition), new Field('secret', FieldOperator.INCLUDE, condition)]),
            ]) {
                for (const output of run(fields)) {
                    expect(names(output)).toEqual(['secret']);
                    expect(output.value[0]!.condition).toBe(condition);
                }
            }
        });

        it('should refuse a later occurrence whose condition would be discarded', () => {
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
        it('should refuse to discard a field condition on name collision', () => {
            const conditioned = new Fields([new Field('secret', undefined, eq('realm_id', 'a'))]);
            const unconditioned = new Fields([new Field('secret')]);

            try {
                unconditioned.merge(conditioned);
                expect.fail('should have thrown');
            } catch (e) {
                expect(e).toBeInstanceOf(MergeError);
                expect((e as MergeError).code).toBe(ErrorCode.FIELDS_CONDITION_DISCARDED);
            }
        });

        it('should refuse to show a field the other side hides', () => {
            const internal = new Fields([new Field('realmId', undefined, undefined, undefined, true)]);
            const shown = new Fields([new Field('realmId')]);

            expect(() => shown.merge(internal)).toThrow(expect.objectContaining({ code: ErrorCode.FIELDS_CONDITION_DISCARDED }));
            expect(internal.merge(shown).value[0]?.internal).toBe(true);
        });

        it('should refuse when both sides carry different conditions on the same field', () => {
            const left = new Fields([new Field('secret', undefined, eq('realm_id', 'a'))]);
            const right = new Fields([new Field('secret', undefined, eq('realm_id', 'b'))]);

            expect(() => left.merge(right)).toThrowError(MergeError);
        });

        it('should keep a receiver-side condition when the other side has none', () => {
            const condition = eq('realm_id', 'a');
            const conditioned = new Fields([new Field('secret', undefined, condition)]);
            const unconditioned = new Fields([new Field('secret'), new Field('id')]);

            const output = conditioned.merge(unconditioned);

            expect(names(output)).toEqual(['secret', 'id']);
            expect(output.value[0]?.condition).toBe(condition);
        });

        it('should tolerate the identical condition instance on both sides', () => {
            const condition = eq('realm_id', 'a');
            const left = new Fields([new Field('secret', undefined, condition)]);
            const right = new Fields([new Field('secret', undefined, condition)]);

            const output = left.merge(right);

            expect(names(output)).toEqual(['secret']);
            expect(output.value[0]?.condition).toBe(condition);
        });
    });
});
