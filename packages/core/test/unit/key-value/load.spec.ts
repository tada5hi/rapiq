/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    Field,
    Fields,
    KeyValueSourceRegistry,
    Query,
    Sort,
    Sorts,
    assertKeyValueUsage,
    collectConditionFields,
    elemMatch,
    eq,
    flatKeyValueMount,
    hydrateKeyValueSelections,
    nestedKeyValueMount,
    normalizeKeyValueParent,
    or,
    selectKeyValueLoads,
} from '../../../src';
import type {
    KeyValueGate,
    KeyValueSource,
    ObjectLiteral,
} from '../../../src';

type Source = KeyValueSource & { paths?: string[] };

function build(mount = flatKeyValueMount(['locale', 'theme']), paths?: string[]) : Source {
    return {
        mount,
        decode: (row) => row.value,
        encode: (operand) => ({ value: String(operand) }),
        ...(paths ? { paths } : {}),
    };
}

const settings = build(flatKeyValueMount(['locale', 'theme']), ['', 'user']);
const attributes = build(nestedKeyValueMount('attributes'));
const registry = new KeyValueSourceRegistry([settings, attributes], { ownersOf: (item) => item.paths ?? [''] });

function loads(fields: (string | [string, string])[], relations: string[] = [], gate?: KeyValueGate) {
    return selectKeyValueLoads(
        registry,
        fields.map((field) => (typeof field === 'string' ? { name: field } : { name: field[0], operator: field[1] })),
        { relations: relations.map((name) => ({ name, keyValueGate: name === 'attributes' ? gate : undefined })) },
    ).map((selection) => ({
        scope: selection.scope,
        names: selection.names,
        ...(selection.excluded ? { excluded: selection.excluded } : {}),
        ...(selection.keyValueGate ? { gated: true } : {}),
    }));
}

function expectFeature(fn: () => unknown, feature: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as { feature?: string }).feature).toEqual(feature);
}

describe('src/key-value/load', () => {
    describe('selectKeyValueLoads', () => {
        it('loads every served name of a scope without a fieldset', () => {
            expect(loads([], ['user'])).toEqual([
                { scope: '', names: ['locale', 'theme'] },
                { scope: 'user', names: ['locale', 'theme'] },
            ]);
        });

        it('loads only the requested names of a narrowed scope', () => {
            expect(loads(['locale', 'user.theme'], ['user'])).toEqual([
                { scope: '', names: ['locale'] },
                { scope: 'user', names: ['theme'] },
            ]);
        });

        it('loads nothing for a scope narrowed to columns', () => {
            expect(loads(['id', 'user.name'], ['user'])).toEqual([]);
        });

        it('keeps an included relation whole for a pick of a deeper relation', () => {
            expect(loads(['id', 'user.realm.name'], ['user'])).toEqual([
                { scope: 'user', names: ['locale', 'theme'] },
            ]);
        });

        it('subtracts exclusions', () => {
            expect(loads([['theme', '-'], ['user.locale', '-']], ['user'])).toEqual([
                { scope: '', names: ['locale'] },
                { scope: 'user', names: ['theme'] },
            ]);
        });

        it('loads a requested name of a relation without an include', () => {
            expect(loads(['id', 'user.locale'])).toEqual([
                { scope: 'user', names: ['locale'] },
            ]);
        });

        it('loads nothing for a relation joined for a filter only', () => {
            expect(loads(['id'])).toEqual([]);
        });

        it('loads a key-value relation whole, through its gate, or by its requested keys', () => {
            const gate : KeyValueGate = (keys) => keys;

            expect(loads(['id'], ['attributes'], gate)).toEqual([
                {
                    scope: '',
                    names: undefined,
                    gated: true,
                },
            ]);
            expect(loads(['id', 'attributes.a'], [], gate)).toEqual([
                { scope: '', names: ['a'] },
            ]);
        });

        it('asks the adapter whether a scope is narrowed', () => {
            const output = selectKeyValueLoads(registry, [{ name: 'attributes.a' }], { narrowed: () => false });

            expect(output.map((selection) => [selection.scope, selection.names])).toEqual([
                ['', ['locale', 'theme']],
                ['', ['a']],
            ]);
        });
    });

    describe('hydrateKeyValueSelections', () => {
        const rows : Record<number, ObjectLiteral[]> = {
            1: [{ name: 'locale', value: 'de' }],
            7: [{ name: 'theme', value: 'dark' }],
        };
        const options = {
            rowsOf: (_source: Source, entity: ObjectLiteral) => rows[entity.id] || [],
            nameOf: (_source: Source, row: ObjectLiteral) => String(row.name),
        };

        it('mounts onto the records of each scope and fills a requested name without a row', () => {
            const records : ObjectLiteral[] = [{ id: 1, user: { id: 7 } }, { id: 2, user: null }];
            const mounted : string[] = [];
            const output = hydrateKeyValueSelections(registry, records, [
                {
                    source: settings,
                    scope: '',
                    names: ['locale'],
                },
                {
                    source: settings,
                    scope: 'user',
                    names: ['locale', 'theme'],
                },
            ], {
                ...options,
                mounted: (selection) => {
                    mounted.push(selection.scope); 
                }, 
            });

            expect(output).toBeUndefined();
            expect(records).toEqual([
                {
                    id: 1,
                    locale: 'de',
                    user: {
                        id: 7,
                        locale: null,
                        theme: 'dark',
                    },
                },
                {
                    id: 2,
                    locale: null,
                    user: null,
                },
            ]);
            expect(mounted).toEqual(['', 'user']);
        });

        it('answers a Promise only for an asynchronous gate', async () => {
            const records : ObjectLiteral[] = [{ id: 1 }];
            const gate : KeyValueGate = async (keys) => keys.filter((key) => key !== 'attributes.locale');
            const output = hydrateKeyValueSelections(registry, records, [
                {
                    source: attributes,
                    scope: '',
                    names: undefined,
                    keyValueGate: gate,
                },
            ], options);

            expect(output).toBeInstanceOf(Promise);
            await output;
            expect(records).toEqual([{ id: 1, attributes: {} }]);
        });
    });

    describe('assertKeyValueUsage', () => {
        it('refuses a sort by a served name', () => {
            expectFeature(
                () => assertKeyValueUsage(registry, new Query({ sorts: new Sorts([new Sort('user.locale')]) })),
                'sorts:key-value',
            );
        });

        it('refuses a field gate reading a served name of its record', () => {
            expectFeature(
                () => assertKeyValueUsage(registry, new Query({ fields: new Fields([new Field('user.email', undefined, eq('locale', 'de'))]) })),
                'fields:condition-key-value',
            );

            expect(() => assertKeyValueUsage(registry, new Query({
                fields: new Fields([new Field('user.email', undefined, eq('name', 'x'))]),
                sorts: new Sorts([new Sort('name')]),
            }))).not.toThrow();
        });
    });

    describe('helpers', () => {
        it('collects the fields of a condition tree once, without an elemMatch interior', () => {
            expect(collectConditionFields(or(eq('a', 1), eq('b', 1), eq('a', 2), elemMatch('items', eq('c', 1))))).toEqual(['a', 'b', 'items']);
            expect(collectConditionFields(undefined)).toEqual([]);
        });

        it('normalizes a parent id', () => {
            expect(normalizeKeyValueParent(7)).toEqual('7');
            expect(normalizeKeyValueParent(7n)).toEqual('7');
            expect(normalizeKeyValueParent(new Uint8Array([1, 171]))).toEqual('01ab');
            expect(normalizeKeyValueParent('x')).toEqual('x');
        });
    });
});
