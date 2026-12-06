/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import type {
    ConditionPlan,
    KeyLoadRequest,
    ObjectLiteral,
    ScopedKey,
} from '@rapiq/core';
import { defineQuery } from '@rapiq/core';
import type {
    MemoryKeyFragment,
    MemoryKeyLoad,
    MemoryKeyLoaded,
    MemoryKeyResolver,
} from '../../src';
import { applyQuery, applyQueryAsync } from '../../src';
import type { CustomKeyServing, WeatherService } from '../data/custom-key-resolvers';
import { createMatrixResolver } from '../data/key-resolver-matrix';
import {
    REVISION,
    buildCustomKeyResolverQuery,
    buildCustomKeyResolverRecords,
    computeContactValues,
    contactKeys,
    createRemoteKeys,
    createWeatherService,
    customKeyResolverCases,
    customKeyResolverConditionCases,
    customKeyResolverData,
    customKeyResolverPage,
    customKeyResolverPaths,
    displayKeys,
    expectCustomKeyRefusal,
    handleOf,
    pageCustomKeyCalls,
    pageCustomKeyRecords,
    planContactLeaf,
    projectCustomKeyRecords,
    readCustomKeyName,
    requireContactColumns,
    revisionKeys,
    selectCustomKeyReads,
    temperatureKeys,
    temperatureOf,
    weatherKeys,
    writeCustomKeys,
} from '../data/custom-key-resolvers';

type NamedLoad = MemoryKeyLoad & { names: string[] };

/**
 * B: keys computed from the record's own columns, which a load requires
 * and never reads, filterable by an equality.
 */
class ComputedKeys implements MemoryKeyResolver {
    constructor(
        readonly serving: CustomKeyServing,
        readonly paths: string[],
    ) {}

    has(key: ScopedKey) : boolean {
        return this.paths.includes(key.scope) && !!readCustomKeyName(this.serving, key.name);
    }

    filter(key: ScopedKey, plan: ConditionPlan) : MemoryKeyFragment {
        const leaf = planContactLeaf(key, plan);
        const fold = (value: unknown) => (leaf.caseFold ? String(value).toLowerCase() : String(value));

        return (record) => {
            const equal = !!record &&
                typeof leaf.email !== 'undefined' &&
                fold((record as ObjectLiteral).email) === fold(leaf.email);

            return leaf.negated ? !equal : equal;
        };
    }

    planLoads(request: KeyLoadRequest) : NamedLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => this.paths.includes(scope))
            .map((read) => ({
                scope: read.scope,
                names: read.names,
                requires: requireContactColumns(read.names),
            }));
    }

    mount(entities: ObjectLiteral[], { load }: MemoryKeyLoaded<NamedLoad>) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, computeContactValues(entity));
        }
    }
}

/**
 * E: the same value on every record, computed from nothing: its load
 * reads no rows and requires no column.
 */
class ConstantKeys implements MemoryKeyResolver {
    constructor(
        readonly serving: CustomKeyServing,
        readonly paths: string[],
    ) {}

    has(key: ScopedKey) : boolean {
        return this.paths.includes(key.scope) && !!readCustomKeyName(this.serving, key.name);
    }

    planLoads(request: KeyLoadRequest) : NamedLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => this.paths.includes(scope))
            .map((read) => ({ scope: read.scope, names: read.names }));
    }

    mount(entities: ObjectLiteral[], { load }: MemoryKeyLoaded<NamedLoad>) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, { revision: REVISION });
        }
    }
}

function createKeyResolvers(paths: string[], service: WeatherService) : MemoryKeyResolver[] {
    return [
        createRemoteKeys(temperatureKeys, paths, service),
        createRemoteKeys(weatherKeys, paths, service),
        new ComputedKeys(contactKeys, paths),
        new ComputedKeys(displayKeys, paths),
        new ConstantKeys(revisionKeys, paths),
    ];
}

describe('custom key resolvers (memory)', () => {
    const cases = [...customKeyResolverCases, ...customKeyResolverConditionCases];

    it.each(cases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
        const service = createWeatherService();
        const run = () => applyQueryAsync(
            buildCustomKeyResolverQuery(item.input),
            buildCustomKeyResolverRecords(item.root),
            { keyResolvers: createKeyResolvers(customKeyResolverPaths[item.root], service) },
        );

        if (!Array.isArray(item.expected)) {
            await expectCustomKeyRefusal(run, item.expected);

            return;
        }

        const output = await run();

        expect(projectCustomKeyRecords(output.data, item.root)).toEqual(item.expected);
        expect(service.sortedCalls()).toEqual(item.calls ?? []);
    });

    it.each(cases.filter((item) => Array.isArray(item.expected)).map((item) => [item.id, item.label, item] as const))('%s: %s (a page)', async (_id, _label, item) => {
        const service = createWeatherService();
        const output = await applyQueryAsync(
            buildCustomKeyResolverQuery(item.input, customKeyResolverPage),
            buildCustomKeyResolverRecords(item.root),
            { keyResolvers: createKeyResolvers(customKeyResolverPaths[item.root], service) },
        );
        const expected = item.expected as ObjectLiteral[];

        expect(projectCustomKeyRecords(output.data, item.root)).toEqual(pageCustomKeyRecords(expected));
        expect(output.total).toBe(expected.length);
        expect(service.sortedCalls()).toEqual(pageCustomKeyCalls(item));
    });

    it.each([
        // the items of one user reference one combination, read once.
        ['users', ['id', 'handle']],
        ['items', ['id', 'user.handle']],
    ] as const)('reads a remote key referenced by two columns (%s)', async (root, fields) => {
        const { calls, resolver } = createMatrixResolver('remote-two', customKeyResolverPaths[root])!;
        const output = await applyQueryAsync(
            buildCustomKeyResolverQuery({ fields: [...fields] }),
            buildCustomKeyResolverRecords(root),
            { keyResolvers: [resolver] },
        );
        const handle = (user: ObjectLiteral) => (user.realm_id === null ? null : handleOf(user.realm_id, user.email));

        expect(projectCustomKeyRecords(output.data, root)).toEqual(root === 'users' ?
            customKeyResolverData.users.map((user) => ({ id: user.id, handle: handle(user) })) :
            customKeyResolverData.items.map((item) => ({
                id: item.id,
                user: { handle: handle(customKeyResolverData.users.find((user) => user.id === item.user_id)!) },
            })));
        // a user without a realm references nothing.
        expect(calls).toEqual([['[1,"1@example.com"]', '[1,"4@example.com"]', '[2,"3@example.com"]']]);
    });

    it('applies a synchronous resolver synchronously, and refuses an asynchronous read there', () => {
        const service = createWeatherService();
        const keyResolvers = createKeyResolvers([''], service);
        const records = buildCustomKeyResolverRecords('users');

        expect(applyQuery(defineQuery({ fields: ['id', 'contact'] }), records, { keyResolvers }).data)
            .toEqual(records.map((record) => ({ id: record.id, contact: computeContactValues(record).contact })));

        expect(() => applyQuery(defineQuery({ fields: ['id', 'temperature'] }), records, { keyResolvers }))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:async-mount', issues: [] }));
    });

    it('reads each load of a page once the earlier loads mounted', async () => {
        const events : string[] = [];
        // the first resolver mounts the property the second correlates on.
        const external : MemoryKeyResolver = {
            has: (key) => key.name === 'externalId',
            planLoads: (request) => (request.keys.length > 0 ? [{ scope: '' }] : []),
            mount: (entities) => {
                events.push('mount:external');

                for (const entity of entities) {
                    entity.externalId = `x${entity.id}`;
                }
            },
        };
        const remote = (async: boolean) : MemoryKeyResolver => ({
            has: (key) => key.name === 'remote',
            planLoads: (request) => (request.keys.length > 0 ? [{
                scope: '',
                reference: 'externalId',
                fetch: (ids) => {
                    events.push(`fetch:${ids.join(',')}`);

                    const rows = ids.map((id) => ({ id, value: `${String(id)}!` }));

                    return async ? Promise.resolve(rows) : rows;
                },
            }] : []),
            mount: (entities, { rows, referenceOf }) => {
                events.push('mount:remote');

                for (const entity of entities) {
                    entity.remote = rows.find((row) => row.id === referenceOf(entity))?.value ?? null;
                }
            },
        });
        const query = defineQuery({ fields: ['id', 'externalId', 'remote'] });
        const records = [{ id: 1 }, { id: 2 }];
        const expected = [
            {
                id: 1,
                externalId: 'x1',
                remote: 'x1!',
            },
            {
                id: 2,
                externalId: 'x2',
                remote: 'x2!',
            },
        ];

        expect(applyQuery(query, records, { keyResolvers: [external, remote(false)] }).data).toEqual(expected);
        expect(events).toEqual(['mount:external', 'fetch:x1,x2', 'mount:remote']);

        events.length = 0;

        expect((await applyQueryAsync(query, records, { keyResolvers: [external, remote(true)] })).data).toEqual(expected);
        expect(events).toEqual(['mount:external', 'fetch:x1,x2', 'mount:remote']);
    });

    it('mounts onto a copy of a record two records share, never onto the input', async () => {
        const service = createWeatherService();
        const shared = { id: 1, email: '1@example.com' };
        const records = [{ id: 1, user: shared }, { id: 2, user: shared }];
        const output = await applyQueryAsync(
            defineQuery({ fields: ['id', 'user.temperature', 'user.contact'] }),
            records,
            { keyResolvers: createKeyResolvers(['user'], service) },
        );

        expect(output.data).toEqual([
            { id: 1, user: { temperature: temperatureOf(1), contact: 'mailto:1@example.com' } },
            { id: 2, user: { temperature: temperatureOf(1), contact: 'mailto:1@example.com' } },
        ]);
        expect(shared).toEqual({ id: 1, email: '1@example.com' });
        expect(service.calls).toEqual([[1]]);
    });

    it('reads a reference and a required column naming a nested property, an embedded primary key say', async () => {
        const resolver : MemoryKeyResolver = {
            has: (key) => key.name === 'code',
            planLoads: (request) => (request.keys.length > 0 ? [{
                scope: '',
                reference: 'identity.id',
                // the records keep every property: any path is one of them.
                requires: ['identity.id'],
                fetch: (references) => references.map((reference) => ({ reference, code: `#${String(reference)}` })),
            }] : []),
            mount: (entities, { rows, referenceOf }) => {
                for (const entity of entities) {
                    entity.code = rows.find((row) => row.reference === referenceOf(entity))?.code ?? null;
                }
            },
        };
        const records = [{ identity: { id: 'b1' } }, { identity: { id: 'b2' } }];

        expect((await applyQueryAsync(defineQuery({ fields: ['code'] }), records, { keyResolvers: [resolver] })).data)
            .toEqual([{ code: '#b1' }, { code: '#b2' }]);
    });

    it('reads a reference naming a property with an escaped dot as that one property', async () => {
        const resolver : MemoryKeyResolver = {
            has: (key) => key.name === 'code',
            planLoads: (request) => (request.keys.length > 0 ? [{
                scope: '',
                reference: 'a\\.b',
                fetch: (references) => references.map((reference) => ({ reference, code: `#${String(reference)}` })),
            }] : []),
            mount: (entities, { rows, referenceOf }) => {
                for (const entity of entities) {
                    entity.code = rows.find((row) => row.reference === referenceOf(entity))?.code ?? null;
                }
            },
        };
        const records = [{ 'a.b': 7, a: { b: 8 } }];

        expect((await applyQueryAsync(defineQuery({ fields: ['code'] }), records, { keyResolvers: [resolver] })).data)
            .toEqual([{ code: '#7' }]);
    });

    it('refuses a load reading rows without a reference', () => {
        const resolver : MemoryKeyResolver = {
            has: (key) => key.name === 'temperature',
            planLoads: () => [{ scope: '', fetch: () => [] }],
            mount: () => undefined,
        };

        expect(() => applyQuery(defineQuery({ fields: ['temperature'] }), [{ id: 1 }], { keyResolvers: [resolver] }))
            .toThrow(expect.objectContaining({ feature: 'key-load:reference' }));
    });
});
