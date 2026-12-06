/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ConditionPlan,
    KeyLoad,
    KeyLoaded,
    ObjectLiteral,
    PortableKeyResolver,
    SchemaKey,
} from '../../../src';
import {
    computedKey,
    gte,
    remoteKey,
} from '../../../src';

const key = (name: string, excluded = false) : SchemaKey => ({
    schema: 'user',
    name,
    ...(excluded ? { excluded } : {}),
});

/**
 * Plan and mount one load of `resolver` for `records`, the way an
 * adapter does: the fetch with the distinct references, the mount with
 * the rows it answered.
 */
async function hydrate(
    resolver: PortableKeyResolver,
    records: ObjectLiteral[],
    keys: SchemaKey[],
    whole = false,
) : Promise<KeyLoad[]> {
    const loads = resolver.planLoads({ keys, whole }, undefined);

    for (const load of loads) {
        const read = (record: ObjectLiteral) => {
            const columns = typeof load.reference === 'string' ? [load.reference] : load.reference || [];

            return columns.length === 1 ? record[columns[0]!] : Object.fromEntries(columns.map((column) => [column, record[column]]));
        };
        const references = records.map(read);
        const rows = load.fetch ? await load.fetch(references) : [];
        const loaded : KeyLoaded = {
            load,
            rows,
            referenceOf: (record) => references[records.indexOf(record)],
        };

        resolver.mount(records, loaded);
    }

    return loads;
}

describe('src/key-resolver/portable', () => {
    describe('computedKey', () => {
        const fullName = computedKey({
            name: 'fullName',
            requires: ['first', 'last'],
            compute: (record) => (record.first ? `${record.first} ${record.last}` : null),
        });
        const display = computedKey({
            name: 'display.*',
            requires: ['email', 'id'],
            compute: (record) => ({ contact: `mailto:${record.email}`, label: `#${record.id}` }),
        });

        it('claims its name, or the prefix and every key below it', () => {
            expect(fullName.has(key('fullName'), undefined)).toBe(true);
            expect(fullName.has(key('first'), undefined)).toBe(false);
            expect(display.has(key('display'), undefined)).toBe(true);
            expect(display.has(key('display.contact'), undefined)).toBe(true);
            expect(display.has(key('contact'), undefined)).toBe(false);
        });

        it('requires its columns and mounts what compute answers, null for nothing', async () => {
            const records : ObjectLiteral[] = [{ first: 'Ada', last: 'Lovelace' }, { first: null }];
            const loads = await hydrate(fullName, records, [key('fullName')]);

            expect(loads).toEqual([expect.objectContaining({ requires: ['first', 'last'] })]);
            expect(loads[0]!.reference).toBeUndefined();
            expect(records.map((record) => record.fullName)).toEqual(['Ada Lovelace', null]);
        });

        it('loads a flat key for records read whole, never a prefix', async () => {
            expect(fullName.planLoads({ keys: [], whole: true }, undefined)).toHaveLength(1);
            expect(display.planLoads({ keys: [], whole: true }, undefined)).toEqual([]);
            expect(fullName.planLoads({ keys: [], whole: false }, undefined)).toEqual([]);
        });

        it('mounts the requested keys of a prefix map, without the excluded ones', async () => {
            const whole : ObjectLiteral[] = [{ id: 1, email: 'a@b' }];
            const named : ObjectLiteral[] = [{ id: 1, email: 'a@b' }];
            const rest : ObjectLiteral[] = [{ id: 1, email: 'a@b' }];

            await hydrate(display, whole, [key('display')]);
            await hydrate(display, named, [key('display.label')]);
            await hydrate(display, rest, [key('display'), key('display.label', true)]);

            expect(whole[0]!.display).toEqual({ contact: 'mailto:a@b', label: '#1' });
            expect(named[0]!.display).toEqual({ label: '#1' });
            expect(rest[0]!.display).toEqual({ contact: 'mailto:a@b' });
        });

        it('serves no filter without one', () => {
            expect(fullName.condition).toBeUndefined();
            expect(fullName.filter).toBeUndefined();
        });

        it('answers a filter leaf with the condition its filter answers', () => {
            const plans : ConditionPlan[] = [];
            const isAdult = computedKey({
                name: 'isAdult',
                requires: ['age'],
                compute: (record) => record.age >= 18,
                filter: (plan) => {
                    plans.push(plan);

                    return plan.kind === 'compare' && plan.value === true ? gte('age', 18) : undefined;
                },
            });
            const plan : ConditionPlan = {
                kind: 'compare',
                op: 'eq',
                field: 'isAdult',
                value: true,
                caseFold: false,
                negated: false,
            };

            expect(isAdult.condition!(key('isAdult'), plan, undefined)).toEqual(gte('age', 18));
            expect(isAdult.condition!(key('isAdult'), { ...plan, value: 'yes' }, undefined)).toBeUndefined();
            expect(plans).toEqual([plan, { ...plan, value: 'yes' }]);
        });

        it('keeps the columns it requires, whatever the list it was given becomes', () => {
            const requires = ['age'];
            const resolver = computedKey({
                name: 'isAdult',
                requires,
                compute: () => null,
            });

            requires.push('email');

            expect(resolver.planLoads({ keys: [key('isAdult')], whole: false }, undefined))
                .toEqual([expect.objectContaining({ requires: ['age'] })]);
        });

        it('is a plain object of own members: a copy is the same resolver', async () => {
            const copy = { ...fullName };
            const records : ObjectLiteral[] = [{ first: 'Ada', last: 'Lovelace' }];

            expect(copy.has(key('fullName'), undefined)).toBe(true);

            await hydrate(copy, records, [key('fullName')]);

            expect(records[0]!.fullName).toEqual('Ada Lovelace');
        });

        it('refuses a name that is no undotted key or wildcard prefix', () => {
            for (const name of ['a.b', '', 'a.b.c.*.x']) {
                expect(() => computedKey({ name, compute: () => null }))
                    .toThrow(expect.objectContaining({ feature: 'key-resolver:name', issues: [] }));
            }
        });
    });

    describe('remoteKey', () => {
        it('fetches the values of the distinct references and mounts each by its reference', async () => {
            const calls : unknown[][] = [];
            const temperature = remoteKey({
                name: 'temperature',
                fetch: (ids) => {
                    calls.push(ids);

                    return new Map(ids.filter((id) => id !== 2).map((id) => [id, Number(id) * 10]));
                },
            });
            const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }, { id: 1 }];
            const loads = await hydrate(temperature, records, [key('temperature')]);

            expect(loads[0]!.reference).toEqual('id');
            expect(calls).toEqual([[1, 2, 1]]);
            expect(records.map((record) => record.temperature)).toEqual([10, null, 10]);
            expect(temperature.condition).toBeUndefined();
            expect(temperature.filter).toBeUndefined();
        });

        it('keeps references apart by type and value: 1 and \'1\' are two, equal dates one', async () => {
            const at = new Date(0);
            const remote = remoteKey({
                name: 'kind',
                fetch: () => new Map<unknown, unknown>([[1, 'numeric'], ['1', 'textual'], [at, 'date']]),
            });
            const records : ObjectLiteral[] = [{ id: 1 }, { id: '1' }, { id: new Date(0) }];

            await hydrate(remote, records, [key('kind')]);

            expect(records.map((record) => record.kind)).toEqual(['numeric', 'textual', 'date']);
        });

        it('defaults the reference to id on every adapter', () => {
            const options = { name: 'temperature', fetch: () => new Map() };
            const request = { keys: [key('temperature')], whole: false };

            expect(remoteKey(options).planLoads(request, undefined)[0]!.reference).toEqual('id');
            expect(remoteKey({ ...options, reference: ['lat', 'lon'] })
                .planLoads(request, undefined)[0]!.reference).toEqual(['lat', 'lon']);
        });

        it('refuses a fetch answering no Map', async () => {
            const broken = remoteKey({ name: 'temperature', fetch: () => [[1, 20]] as never });

            await expect(hydrate(broken, [{ id: 1 }], [key('temperature')]))
                .rejects.toThrow(expect.objectContaining({ feature: 'key-resolver:fetch', issues: [] }));
        });

        it('mounts a prefix map per reference, {} for a reference without one', async () => {
            const weather = remoteKey({
                name: 'weather.*',
                fetch: (ids) => new Map([[ids[0], { temperature: 20, humidity: 40 }]]),
            });
            const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }];

            await hydrate(weather, records, [key('weather.humidity')]);

            expect(records.map((record) => record.weather)).toEqual([{ humidity: 40 }, {}]);
        });
    });
});
