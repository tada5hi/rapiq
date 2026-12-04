/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    ErrorCode,
    KeyValueSourceRegistry,
    flatKeyValueMount,
    nestedKeyValueMount,
} from '../../../../src';
import type { KeyValueMount, KeyValueRowReader, KeyValueSource } from '../../../../src';

function expectUnsupported(fn: () => unknown, feature: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as AdapterError).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
    expect((error as { feature?: string }).feature).toEqual(feature);
}

function expectOverlap(fn: () => unknown) {
    expectUnsupported(fn, 'key-value:overlap');
}

type Source = KeyValueSource & { id: string };

function build(mount: KeyValueMount = nestedKeyValueMount('attributes'), id = 'user_attributes'): Source {
    return {
        id,
        mount,
        decode: (row) => row.value,
        encode: (operand) => ({ value: String(operand) }),
    };
}

const reader : KeyValueRowReader = {
    parentOf: (record) => record.id,
    parentOfRow: (row) => row.user_id,
    nameOfRow: (row) => row.name,
};

const rows = [
    {
        user_id: 1, 
        name: 'department', 
        value: 'sales', 
    },
    {
        user_id: 1, 
        name: 'app.theme', 
        value: 'dark', 
    },
    {
        user_id: 2, 
        name: 'department', 
        value: 'ops', 
    },
];

describe('src/key-value (nested mount)', () => {
    describe('nested', () => {
        it('resolves keys under the relation, dots kept', () => {
            const mount = nestedKeyValueMount('attributes');

            expect(mount.relation).toEqual('attributes');
            expect(mount.names).toBeUndefined();
            expect(mount.resolve('attributes.department')).toEqual('department');
            expect(mount.resolve('attributes.app.theme')).toEqual('app.theme');
            expect(mount.resolve('attributes')).toBeUndefined();
            expect(mount.resolve('attributes.')).toBeUndefined();
            expect(mount.resolve('department')).toBeUndefined();
            expect(mount.resolve('attributesx.department')).toBeUndefined();
        });

        it('mounts the values as a plain object under the relation', () => {
            const entity : Record<string, unknown> = { id: 1 };
            const values : Record<string, unknown> = Object.create(null);

            values.department = 'sales';
            values['app.theme'] = 'dark';

            nestedKeyValueMount('attributes').apply(entity, values);

            expect(entity.attributes).toEqual({ department: 'sales', 'app.theme': 'dark' });
            expect(Object.getPrototypeOf(entity.attributes)).toBe(Object.prototype);
        });

        it('mounts a __proto__ key as an own property of the map', () => {
            const entity : Record<string, unknown> = { id: 1 };
            const values : Record<string, unknown> = Object.create(null);
            const proto = '__proto__';

            values[proto] = { polluted: true };

            nestedKeyValueMount('attributes').apply(entity, values);

            const map = entity.attributes as Record<string, unknown>;

            expect(Object.getPrototypeOf(map)).toBe(Object.prototype);
            expect(Object.getOwnPropertyDescriptor(map, '__proto__')?.value).toEqual({ polluted: true });
            expect(map.polluted).toBeUndefined();
        });

        it('refuses a relation that is not a root relation', () => {
            expectUnsupported(() => nestedKeyValueMount(''), 'key-value:nested-relation');
            expectUnsupported(() => nestedKeyValueMount('attributes.app'), 'key-value:nested-relation');
        });

        it('flat never answers a dotted key', () => {
            expect(flatKeyValueMount(['a.b']).resolve('a.b')).toBeUndefined();
        });
    });

    describe('KeyValueSourceRegistry', () => {
        it('resolves a dotted key of a nested table', () => {
            const t1 = build();
            const registry = new KeyValueSourceRegistry([t1]);

            expect(registry.resolve('attributes.app.theme')).toEqual({
                source: t1,
                scope: '',
                key: 'app.theme',
                name: 'app.theme',
            });
            expect(registry.resolve('attributes.department')?.key).toEqual('department');
            expect(registry.resolve('attributes')).toBeUndefined();
            expect(registry.resolve('department')).toBeUndefined();
        });

        it('refuses two nested tables serving the same relation', () => {
            expectOverlap(() => new KeyValueSourceRegistry([build(), build(nestedKeyValueMount('attributes'), 'other')]));
        });

        it('accepts root relations sharing a leading substring', () => {
            const t1 = build();
            const t2 = build(nestedKeyValueMount('attr'), 'other');
            const registry = new KeyValueSourceRegistry([t1, t2]);

            expect(registry.resolve('attr.a')?.source).toBe(t2);
            expect(registry.resolve('attributes.a')?.source).toBe(t1);
            expect(registry.select([], { relations: ['attr'] })).toEqual([{
                source: t2, 
                scope: '', 
                names: undefined, 
            }]);
        });

        it('tells a nested key from a flat name', () => {
            const registry = new KeyValueSourceRegistry([build(), build(flatKeyValueMount(['clientId']), 'other')]);

            expect(registry.isRelation('attributes')).toBe(true);
            expect(registry.isRelation('clientId')).toBe(false);
            expect(registry.isRelationKey('attributes.a')).toBe(true);
            expect(registry.isRelationKey('clientId')).toBe(false);
            expect(registry.isRelationKey('attributes')).toBe(false);
        });

        it('refuses a nested relation a flat table serves as a name', () => {
            expectOverlap(() => new KeyValueSourceRegistry([build(), build(flatKeyValueMount(['attributes']), 'other')]));
        });

        it('accepts a nested table next to a flat one', () => {
            const registry = new KeyValueSourceRegistry([build(), build(flatKeyValueMount(['clientId']), 'other')]);

            expect(registry.resolve('clientId')?.source.id).toEqual('other');
            expect(registry.resolve('attributes.clientId')?.source.id).toEqual('user_attributes');
        });

        it('does not count the relation name itself as an overlap with entity keys', () => {
            const registry = new KeyValueSourceRegistry([build()]);

            expect(() => registry.assertNoOverlap(['id', 'attributes'])).not.toThrow();
        });

        it('selects all rows for an included relation without key fields', () => {
            const t1 = build();
            const registry = new KeyValueSourceRegistry([t1]);

            expect(registry.select([], { relations: ['attributes'] })).toEqual([{
                source: t1, 
                scope: '', 
                names: undefined, 
            }]);
            expect(registry.select([{ name: 'name' }], { relations: ['attributes'] })).toEqual([{
                source: t1, 
                scope: '', 
                names: undefined, 
            }]);
        });

        it('selects the stored names of key fields', () => {
            const t1 = build();
            const registry = new KeyValueSourceRegistry([t1]);

            expect(registry.select([
                { name: 'attributes.department' },
                { name: 'attributes.app.theme' },
                { name: 'attributes.department' },
            ], { relations: ['attributes'] })).toEqual([{
                source: t1, 
                scope: '', 
                names: ['department', 'app.theme'], 
            }]);

            // a key field alone selects as well.
            expect(registry.select([{ name: 'attributes.department' }], { relations: [] }))
                .toEqual([{
                    source: t1, 
                    scope: '', 
                    names: ['department'], 
                }]);
        });

        it('honors exclusions under an included relation', () => {
            const t1 = build();
            const registry = new KeyValueSourceRegistry([t1]);

            expect(registry.select([{ name: 'attributes.secret', operator: '-' }], { relations: ['attributes'] }))
                .toEqual([{
                    source: t1,
                    scope: '',
                    names: undefined, 
                    excluded: ['secret'], 
                }]);
        });

        it('selects nothing without the relation or a key field', () => {
            const registry = new KeyValueSourceRegistry([build()]);

            expect(registry.select([])).toEqual([]);
            expect(registry.select([], { relations: ['realm'] })).toEqual([]);
            // an exclusion alone requests no key.
            expect(registry.select([{ name: 'attributes.secret', operator: '-' }], { relations: [] })).toEqual([]);
            expect(registry.select([{ name: 'name' }], { relations: [] })).toEqual([]);
        });

        it('keeps flat selection unaffected by nested key fields', () => {
            const t1 = build();
            const t2 = build(flatKeyValueMount(['clientId']), 'other');
            const registry = new KeyValueSourceRegistry([t1, t2]);

            expect(registry.select([{ name: 'attributes.department' }], { relations: [] })).toEqual([
                {
                    source: t1, 
                    scope: '', 
                    names: ['department'], 
                },
                {
                    source: t2, 
                    scope: '', 
                    names: ['clientId'], 
                },
            ]);
        });

        it('mounts an empty map for a parent without rows and leaves a missing key absent', () => {
            const t1 = build();
            const registry = new KeyValueSourceRegistry([t1]);
            const records : Record<string, unknown>[] = [{ id: 1 }, { id: 2 }, { id: 3 }];

            registry.mount(records, {
                source: t1, 
                scope: '', 
                names: ['department', 'missing'], 
            }, rows, reader);

            expect(records).toEqual([
                { id: 1, attributes: { department: 'sales' } },
                { id: 2, attributes: { department: 'ops' } },
                { id: 3, attributes: {} },
            ]);
        });

        it('mounts every row for an all-rows selection minus the excluded', () => {
            const t1 = build();
            const registry = new KeyValueSourceRegistry([t1]);
            const records : Record<string, unknown>[] = [{ id: 1 }];

            registry.mount(records, {
                source: t1,
                scope: '',
                names: undefined, 
                excluded: ['department'], 
            }, rows, reader);

            expect(records).toEqual([{ id: 1, attributes: { 'app.theme': 'dark' } }]);
        });
    });
});
