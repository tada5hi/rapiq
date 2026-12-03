/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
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

    it('should keep the keys a validateMany record accepts (truthy, no condition), synchronously', () => {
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

        // a truthy verdict accepts, as at parse time.
        expect(output).toEqual(['attributes.department', 'attributes.theme']);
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
        const validateMany = async (names: string[]) => Object.fromEntries(names.map((name) => [name, name !== 'attributes.b']));
        const gate = bindRelationKeysValidator(defineFieldsSchema({ validateMany }), undefined)!;

        const output = gate(['attributes.a', 'attributes.b']);

        expect(output).toBeInstanceOf(Promise);
        await expect(output).resolves.toEqual(['attributes.a']);
    });

    it('should call a per-key validate once per key, dropping a condition verdict', () => {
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

    it('should refuse an async hook in sync mode', async () => {
        const validateMany = async (names: string[]) => Object.fromEntries(names.map((name) => [name, true]));
        const gate = bindRelationKeysValidator(defineFieldsSchema({ validateMany }), undefined, { sync: true })!;

        expect(() => gate(['attributes.a'])).toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER }));

        const perKey = bindRelationKeysValidator(defineFieldsSchema({ validate: async () => true }), undefined, { sync: true })!;

        expect(() => perKey(['attributes.a'])).toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER }));
    });

    it('should keep a sync hook working in sync mode', () => {
        const gate = bindRelationKeysValidator(defineFieldsSchema({ validate: (name) => name !== 'attributes.b' }), undefined, { sync: true })!;

        expect(gate(['attributes.a', 'attributes.b'])).toEqual(['attributes.a']);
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

    it('should keep a gate from either side on merge', () => {
        const gated = new Query({ relations: new Relations([new Relation('attributes', gate)]) });
        const plain = new Query({ relations: new Relations([new Relation('attributes'), new Relation('realm')]) });

        const left = mergeQueries(gated, plain);

        expect(left.relations.value.map((relation) => relation.name)).toEqual(['attributes', 'realm']);
        expect(left.relations.value[0]!.validateKeys).toBe(gate);

        const right = mergeQueries(plain, gated);

        expect(right.relations.value.map((relation) => relation.name)).toEqual(['attributes', 'realm']);
        expect(right.relations.value[0]!.validateKeys).toBe(gate);
    });

    it('should compose two gates on merge: a key survives only if both keep it', async () => {
        const a = vi.fn((keys: string[]) => keys.filter((key) => key !== 'attributes.a'));
        const b = (keys: string[]) => keys.filter((key) => key !== 'attributes.b');

        const output = mergeQueries(
            new Query({ relations: new Relations([new Relation('attributes', a)]) }),
            new Query({ relations: new Relations([new Relation('attributes', b)]) }),
        );
        const composed = output.relations.value[0]!.validateKeys!;

        // sync when both are sync.
        expect(composed(['attributes.a', 'attributes.b', 'attributes.c'])).toEqual(['attributes.c']);

        const later = async (keys: string[]) => keys.filter((key) => key !== 'attributes.c');
        const async = mergeQueries(
            new Query({ relations: new Relations([new Relation('attributes', a)]) }),
            new Query({ relations: new Relations([new Relation('attributes', later)]) }),
        ).relations.value[0]!.validateKeys!;

        const result = async(['attributes.a', 'attributes.b', 'attributes.c']);

        expect(result).toBeInstanceOf(Promise);
        await expect(result).resolves.toEqual(['attributes.b']);
    });

    it('should settle a pending left gate when the right gate throws', async () => {
        const pending = Promise.withResolvers<string[]>();
        const left = () => pending.promise;
        const right = () => {
            throw new Error('right failed');
        };

        const unhandled = vi.fn();

        process.on('unhandledRejection', unhandled);

        try {
            const composed = mergeQueries(
                new Query({ relations: new Relations([new Relation('attributes', left)]) }),
                new Query({ relations: new Relations([new Relation('attributes', right)]) }),
            ).relations.value[0]!.validateKeys!;

            expect(() => composed(['attributes.a'])).toThrow('right failed');

            pending.reject(new Error('left failed'));
            await new Promise((resolve) => {
                setTimeout(resolve, 10);
            });

            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
        }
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
