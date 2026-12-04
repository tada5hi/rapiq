/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueGate } from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    Field,
    Fields,
    Groups,
    Query,
    Relation,
    Relations,
    and,
    elemMatch,
    eq,
} from '@rapiq/core';
import type { KeyValueMount, KeyValueRowReader, KeyValueTable } from '../../../src';
import {
    Adapter,
    KeyValueTableRegistry,
    flatKeyValueMount,
    nestedKeyValueMount,
    pg,
} from '../../../src';
import { columnGroup } from '../../data/grouped';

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

function build(mount: KeyValueMount = nestedKeyValueMount('attributes'), name = 'user_attributes'): KeyValueTable {
    return {
        table: name,
        mount,
        foreignKey: 'user_id',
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

function query(input: {
    relations?: string[], 
    fields?: [string, string?][], 
    filters?: Query['filters'],
    keyValueGate?: KeyValueGate,
}) : Query {
    return new Query({
        relations: new Relations((input.relations || []).map((name) => new Relation(name, input.keyValueGate))),
        fields: new Fields((input.fields || []).map(([name, operator]) => new Field(name, operator))),
        filters: input.filters,
    });
}

function createAdapter(tables: KeyValueTable[] = [build()]) {
    return new Adapter({
        ...pg,
        rootAlias: 'user',
        keyValueTables: tables,
    });
}

describe('src/adapter/key-value (nested mount)', () => {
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

    describe('KeyValueTableRegistry', () => {
        it('resolves a dotted key of a nested table', () => {
            const t1 = build();
            const registry = new KeyValueTableRegistry([t1]);

            expect(registry.resolve('attributes.app.theme')).toEqual({
                table: t1,
                key: 'app.theme',
                name: 'app.theme',
            });
            expect(registry.resolve('attributes.department')?.key).toEqual('department');
            expect(registry.resolve('attributes')).toBeUndefined();
            expect(registry.resolve('department')).toBeUndefined();
        });

        it('refuses two nested tables serving the same relation', () => {
            expectOverlap(() => new KeyValueTableRegistry([build(), build(nestedKeyValueMount('attributes'), 'other')]));
        });

        it('accepts root relations sharing a leading substring', () => {
            const t1 = build();
            const t2 = build(nestedKeyValueMount('attr'), 'other');
            const registry = new KeyValueTableRegistry([t1, t2]);

            expect(registry.resolve('attr.a')?.table).toBe(t2);
            expect(registry.resolve('attributes.a')?.table).toBe(t1);
            expect(registry.select([], ['attr'])).toEqual([{ table: t2, names: undefined }]);
        });

        it('tells a nested key from a flat name', () => {
            const registry = new KeyValueTableRegistry([build(), build(flatKeyValueMount(['clientId']), 'other')]);

            expect(registry.isRelation('attributes')).toBe(true);
            expect(registry.isRelation('clientId')).toBe(false);
            expect(registry.isRelationKey('attributes.a')).toBe(true);
            expect(registry.isRelationKey('clientId')).toBe(false);
            expect(registry.isRelationKey('attributes')).toBe(false);
        });

        it('refuses a nested relation a flat table serves as a name', () => {
            expectOverlap(() => new KeyValueTableRegistry([build(), build(flatKeyValueMount(['attributes']), 'other')]));
        });

        it('accepts a nested table next to a flat one', () => {
            const registry = new KeyValueTableRegistry([build(), build(flatKeyValueMount(['clientId']), 'other')]);

            expect(registry.resolve('clientId')?.table.table).toEqual('other');
            expect(registry.resolve('attributes.clientId')?.table.table).toEqual('user_attributes');
        });

        it('does not count the relation name itself as an overlap with entity keys', () => {
            const registry = new KeyValueTableRegistry([build()]);

            expect(() => registry.assertNoOverlap(['id', 'attributes'])).not.toThrow();
        });

        it('selects all rows for an included relation without key fields', () => {
            const t1 = build();
            const registry = new KeyValueTableRegistry([t1]);

            expect(registry.select([], ['attributes'])).toEqual([{ table: t1, names: undefined }]);
            expect(registry.select([{ name: 'name' }], ['attributes'])).toEqual([{ table: t1, names: undefined }]);
        });

        it('selects the stored names of key fields', () => {
            const t1 = build();
            const registry = new KeyValueTableRegistry([t1]);

            expect(registry.select([
                { name: 'attributes.department' },
                { name: 'attributes.app.theme' },
                { name: 'attributes.department' },
            ], ['attributes'])).toEqual([{ table: t1, names: ['department', 'app.theme'] }]);

            // a key field alone selects as well.
            expect(registry.select([{ name: 'attributes.department' }], []))
                .toEqual([{ table: t1, names: ['department'] }]);
        });

        it('honors exclusions under an included relation', () => {
            const t1 = build();
            const registry = new KeyValueTableRegistry([t1]);

            expect(registry.select([{ name: 'attributes.secret', operator: '-' }], ['attributes']))
                .toEqual([{
                    table: t1, 
                    names: undefined, 
                    excluded: ['secret'], 
                }]);
        });

        it('selects nothing without the relation or a key field', () => {
            const registry = new KeyValueTableRegistry([build()]);

            expect(registry.select([])).toEqual([]);
            expect(registry.select([], ['realm'])).toEqual([]);
            // an exclusion alone requests no key.
            expect(registry.select([{ name: 'attributes.secret', operator: '-' }], [])).toEqual([]);
            expect(registry.select([{ name: 'name' }], [])).toEqual([]);
        });

        it('keeps flat selection unaffected by nested key fields', () => {
            const t1 = build();
            const t2 = build(flatKeyValueMount(['clientId']), 'other');
            const registry = new KeyValueTableRegistry([t1, t2]);

            expect(registry.select([{ name: 'attributes.department' }], [])).toEqual([
                { table: t1, names: ['department'] },
                { table: t2, names: ['clientId'] },
            ]);
        });

        it('mounts an empty map for a parent without rows and leaves a missing key absent', () => {
            const t1 = build();
            const registry = new KeyValueTableRegistry([t1]);
            const records : Record<string, unknown>[] = [{ id: 1 }, { id: 2 }, { id: 3 }];

            registry.mount(records, { table: t1, names: ['department', 'missing'] }, rows, reader);

            expect(records).toEqual([
                { id: 1, attributes: { department: 'sales' } },
                { id: 2, attributes: { department: 'ops' } },
                { id: 3, attributes: {} },
            ]);
        });

        it('mounts every row for an all-rows selection minus the excluded', () => {
            const t1 = build();
            const registry = new KeyValueTableRegistry([t1]);
            const records : Record<string, unknown>[] = [{ id: 1 }];

            registry.mount(records, {
                table: t1, 
                names: undefined, 
                excluded: ['department'], 
            }, rows, reader);

            expect(records).toEqual([{ id: 1, attributes: { 'app.theme': 'dark' } }]);
        });
    });

    describe('Adapter', () => {
        it('does not join a relation a mount serves', () => {
            const output = createAdapter().execute(query({ relations: ['attributes', 'realm'] }));

            expect(output.relations).toEqual(['realm']);
        });

        it('joins the relation when no mount serves it', () => {
            const output = createAdapter([build(flatKeyValueMount(['clientId']))]).execute(query({ relations: ['attributes'] }));

            expect(output.relations).toEqual(['attributes']);
        });

        it('renders a key-value filter as the key-value exists', () => {
            const output = createAdapter().execute(query({ filters: and(eq('attributes.department', 'sales')) }));

            expect(output.where).toEqual(
                'exists (select 1 from "user_attributes" "user_kv1" ' +
                'where "user_kv1"."user_id" = "user"."id" ' +
                'and "user_kv1"."name" = $1 ' +
                'and lower("user_kv1"."value") = lower($2))',
            );
            expect(output.params).toEqual(['department', 'sales']);
            expect(output.relations).toEqual([]);
        });

        it('renders one exists per key-value filter', () => {
            const output = createAdapter().execute(query({
                filters: and(
                    eq('attributes.department', 'sales'),
                    eq('attributes.app.theme', 'dark'),
                ),
            }));

            expect(output.where.match(/exists \(/g)).toHaveLength(2);
            expect(output.params).toEqual(['department', 'sales', 'app.theme', 'dark']);
        });

        it('loads every row for an included relation', () => {
            const output = createAdapter().execute(query({ relations: ['attributes'] }));

            expect(output.columns).toEqual([]);
            expect(output.keyValueStatements).toHaveLength(1);
            expect(output.keyValueStatements![0]!.names).toBeUndefined();

            const load = output.keyValueStatements![0]!.build([1, 2]);

            expect(load.sql).toEqual('select * from "user_attributes" where "user_id" in ($1, $2)');

            const records : Record<string, unknown>[] = [{ id: 1 }, { id: 3 }];

            output.keyValueStatements![0]!.merge(records, rows);

            expect(records).toEqual([
                { id: 1, attributes: { department: 'sales', 'app.theme': 'dark' } },
                { id: 3, attributes: {} },
            ]);
        });

        it('applies a sync key gate to the loaded names before mounting, synchronously', () => {
            const keyValueGate = vi.fn((keys: string[]) => keys.filter((key) => key !== 'attributes.department'));
            const output = createAdapter().execute(query({ relations: ['attributes'], keyValueGate }));

            const records : Record<string, unknown>[] = [{ id: 1 }, { id: 2 }];
            const result = output.keyValueStatements![0]!.merge(records, rows);

            expect(result).toBeUndefined();
            expect(keyValueGate).toHaveBeenCalledTimes(1);
            expect([...keyValueGate.mock.calls[0]![0]].sort()).toEqual(['attributes.app.theme', 'attributes.department']);
            expect(records).toEqual([
                { id: 1, attributes: { 'app.theme': 'dark' } },
                { id: 2, attributes: {} },
            ]);
        });

        it('keeps only the keys every gate allows for an include accumulated over two queries', () => {
            const adapter = createAdapter();

            adapter.execute(query({
                relations: ['attributes'],
                keyValueGate: (keys) => keys.filter((key) => key !== 'attributes.department'),
            }));

            const output = adapter.execute(query({
                relations: ['attributes'],
                keyValueGate: (keys) => keys.filter((key) => key !== 'attributes.app.theme'),
            }), { clear: false });

            const records : Record<string, unknown>[] = [{ id: 1 }];

            output.keyValueStatements![0]!.merge(records, rows);

            expect(records).toEqual([{ id: 1, attributes: {} }]);
        });

        it('applies an async key gate through the returned promise', async () => {
            const keyValueGate = async (keys: string[]) => keys.filter((key) => key === 'attributes.department');
            const output = createAdapter().execute(query({
                relations: ['attributes'],
                fields: [['name']],
                keyValueGate,
            }));

            const records : Record<string, unknown>[] = [{ id: 1, name: 'x' }];
            const result = output.keyValueStatements![0]!.merge(records, rows);

            expect(result).toBeInstanceOf(Promise);
            // nothing is mounted before the gate answered.
            expect(records).toEqual([{ id: 1, name: 'x' }]);

            await result;

            expect(records).toEqual([{ name: 'x', attributes: { department: 'sales' } }]);
        });

        it('applies the key gate to an exclusion-only fieldset', () => {
            const keyValueGate = vi.fn((keys: string[]) => keys);
            const output = createAdapter().execute(query({
                relations: ['attributes'],
                fields: [['attributes.department', '-']],
                keyValueGate,
            }));

            const records : Record<string, unknown>[] = [{ id: 1 }];

            output.keyValueStatements![0]!.merge(records, rows);

            expect(keyValueGate).toHaveBeenCalledWith(['attributes.app.theme']);
            expect(records).toEqual([{ id: 1, attributes: { 'app.theme': 'dark' } }]);
        });

        it('does not call the key gate for named keys', () => {
            const keyValueGate = vi.fn((keys: string[]) => keys);
            const output = createAdapter().execute(query({
                relations: ['attributes'],
                fields: [['attributes.department']],
                keyValueGate,
            }));

            const records : Record<string, unknown>[] = [{ id: 1 }];

            output.keyValueStatements![0]!.merge(records, rows);

            expect(keyValueGate).not.toHaveBeenCalled();
            expect(records).toEqual([{ id: 1, attributes: { department: 'sales' } }]);
        });

        it('loads the requested keys only', () => {
            const output = createAdapter().execute(query({
                relations: ['attributes'],
                fields: [['attributes.a']],
            }));

            // a relation key does not narrow the root columns.
            expect(output.columns).toEqual([]);
            expect(output.keyValueStatements![0]!.names).toEqual(['a']);
            expect(output.keyValueStatements![0]!.build([1]).sql).toEqual(
                'select * from "user_attributes" where "user_id" in ($1) and "name" in ($2)',
            );
        });

        it('loads an included relation next to sparse root columns and drops the appended parent key', () => {
            const output = createAdapter().execute(query({
                relations: ['attributes'],
                fields: [['name']],
            }));

            expect(output.columns).toEqual(['"user"."name"', '"user"."id"']);
            expect(output.keyValueStatements![0]!.names).toBeUndefined();

            const records : Record<string, unknown>[] = [{ id: 1, name: 'x' }];

            output.keyValueStatements![0]!.merge(records, rows);

            expect(records).toEqual([{ name: 'x', attributes: { department: 'sales', 'app.theme': 'dark' } }]);
        });

        it('refuses a relation below a served relation in a hand-built query', () => {
            expectUnsupported(
                () => createAdapter().execute(query({ relations: ['attributes.x'] })),
                'relations:key-value-child',
            );
        });

        it('refuses an array operator on a served relation in a hand-built query', () => {
            // the relation is never joined, so its alias must not be
            // referenced by a rendered condition.
            expectUnsupported(
                () => createAdapter().execute(query({ filters: elemMatch('attributes', eq('name', 'x')) })),
                'relations:key-value-join',
            );
            expectUnsupported(
                () => createAdapter().execute(query({
                    relations: ['attributes'],
                    filters: elemMatch('attributes', eq('name', 'x')),
                })),
                'relations:key-value-join',
            );
        });

        it('loads nothing for an exclusion-only key without the relation', () => {
            const output = createAdapter().execute(query({ fields: [['attributes.secret', '-']] }));

            expect(output.columns).toEqual([]);
            expect(output.keyValueStatements).toEqual([]);
        });

        it('appends one parent key for a flat include next to an included nested relation', () => {
            const output = createAdapter([build(), build(flatKeyValueMount(['clientId']), 'user_settings')]).execute(query({
                relations: ['attributes'],
                fields: [['name'], ['clientId']],
            }));

            expect(output.columns).toEqual(['"user"."name"', '"user"."id"']);
            expect(output.keyValueStatements).toHaveLength(2);
            expect(output.keyValueStatements![0]!.names).toBeUndefined();
            expect(output.keyValueStatements![1]!.names).toEqual(['clientId']);

            const records : Record<string, unknown>[] = [{ id: 1, name: 'x' }];

            output.keyValueStatements![0]!.merge(records, rows);
            // the parent key survives until the last load merged.
            expect(records[0]!.id).toEqual(1);
            output.keyValueStatements![1]!.merge(records, [{
                user_id: 1, 
                name: 'clientId', 
                value: 'c', 
            }]);

            expect(records).toEqual([{
                name: 'x',
                clientId: 'c',
                attributes: { department: 'sales', 'app.theme': 'dark' },
            }]);
        });

        it('loads nothing for a nested table neither included nor requested', () => {
            const output = createAdapter().execute(query({}));

            expect(output.keyValueStatements).toEqual([]);
        });

        it('does not join a served relation in a grouped read', () => {
            const output = createAdapter().executeGrouped(new Query({
                groups: new Groups([columnGroup('name')]),
                filters: and(eq('attributes.department', 'sales')),
            }));

            expect(output.relations).toEqual([]);
            expect(output.where).toContain('exists (select 1 from "user_attributes" "user_kv1"');
        });
    });
});
