/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Query,
    Relation,
    Relations,
    bindRelationKeysValidator,
    defineFieldsSchema,
    eq,
    mergeQueries,
    pruneRelationsByRelations,
} from '../../../../src';

describe('src/parser/parameter/validate.ts (bindRelationKeysValidator)', () => {
    it('should bind no gate for a schema without a hook', () => {
        expect(bindRelationKeysValidator(defineFieldsSchema({ allowed: ['id'] }), {})).toBeUndefined();
    });

    it('should keep the keys a validateMany record answers exactly true, synchronously', () => {
        const validateMany = vi.fn((names: string[]) => Object.fromEntries(names.map((name) => {
            if (name === 'attributes.salary') {
                return [name, false];
            }

            // a condition verdict has no meaning for a loaded key.
            if (name === 'attributes.location') {
                return [name, eq('id', 1)];
            }

            if (name === 'attributes.theme') {
                return [name, 'yes'];
            }

            return [name, true];
        })));
        const context = { actor: 'a' };
        const gate = bindRelationKeysValidator(defineFieldsSchema({ validateMany }), context)!;

        const output = gate([
            'attributes.department',
            'attributes.salary',
            'attributes.location',
            'attributes.theme',
            'attributes.department',
        ]);

        expect(output).toEqual(['attributes.department']);
        expect(validateMany).toHaveBeenCalledTimes(1);
        expect(validateMany).toHaveBeenCalledWith(
            ['attributes.department', 'attributes.salary', 'attributes.location', 'attributes.theme'],
            context,
            {
                parameter: 'fields', 
                path: '', 
                schema: undefined, 
            },
        );
    });

    it('should drop a key the verdict record omits', () => {
        const gate = bindRelationKeysValidator(defineFieldsSchema({ validateMany: () => ({ 'attributes.a': true }) }), undefined)!;

        expect(gate(['attributes.a', 'attributes.b'])).toEqual(['attributes.a']);
    });

    it('should answer with a promise for an async validateMany', async () => {
        const gate = bindRelationKeysValidator(defineFieldsSchema({ validateMany: async (names) => Object.fromEntries(names.map((name) => [name, name !== 'attributes.b'])) }), undefined)!;

        const output = gate(['attributes.a', 'attributes.b']);

        expect(output).toBeInstanceOf(Promise);
        await expect(output).resolves.toEqual(['attributes.a']);
    });

    it('should call a per-key validate once per key, keeping exact true', () => {
        const validate = vi.fn((name: string) => (name === 'attributes.a' ? true : eq('id', 1)));
        const context = { actor: 'b' };
        const gate = bindRelationKeysValidator(defineFieldsSchema({ validate }), context)!;

        expect(gate(['attributes.a', 'attributes.b'])).toEqual(['attributes.a']);
        expect(validate).toHaveBeenCalledTimes(2);
        expect(validate).toHaveBeenCalledWith('attributes.a', context, {
            parameter: 'fields', 
            path: '', 
            schema: undefined, 
        });
    });

    it('should await an async per-key validate sequentially', async () => {
        const order : string[] = [];
        const gate = bindRelationKeysValidator(defineFieldsSchema({
            validate: async (name) => {
                order.push(name);

                return name !== 'attributes.b';
            },
        }), undefined)!;

        await expect(gate(['attributes.a', 'attributes.b', 'attributes.c'])).resolves.toEqual([
            'attributes.a',
            'attributes.c',
        ]);
        expect(order).toEqual(['attributes.a', 'attributes.b', 'attributes.c']);
    });

    it('should not call the hook for no keys', () => {
        const validateMany = vi.fn(() => ({}));
        const gate = bindRelationKeysValidator(defineFieldsSchema({ validateMany }), undefined)!;

        expect(gate([])).toEqual([]);
        expect(validateMany).not.toHaveBeenCalled();
    });
});

describe('Relation.validateKeys', () => {
    const gate = (keys: string[]) => keys;

    it('should keep the winning relation with its gate on merge', () => {
        const left = new Query({ relations: new Relations([new Relation('attributes', gate)]) });
        const right = new Query({ relations: new Relations([new Relation('attributes'), new Relation('realm')]) });

        const output = mergeQueries(left, right);

        expect(output.relations.value.map((relation) => relation.name)).toEqual(['attributes', 'realm']);
        expect(output.relations.value[0]!.validateKeys).toBe(gate);

        const reversed = mergeQueries(right, left);

        expect(reversed.relations.value[0]!.validateKeys).toBeUndefined();
    });

    it('should keep the gate when pruning other relations', () => {
        const output = pruneRelationsByRelations(
            new Relations([new Relation('attributes', gate), new Relation('realm')]),
            ['realm'],
        );

        expect(output.value.map((relation) => relation.name)).toEqual(['attributes']);
        expect(output.value[0]!.validateKeys).toBe(gate);
    });
});
