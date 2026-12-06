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
import {
    buildCustomKeyResolverQuery,
    buildCustomKeyResolverRecords,
    computeContactValues,
    contactKeys,
    createWeatherService,
    customKeyResolverCases,
    customKeyResolverPaths,
    displayKeys,
    expectCustomKeyRefusal,
    planContactLeaf,
    projectCustomKeyRecords,
    readCustomKeyName,
    requireContactColumns,
    selectCustomKeyReads,
    temperatureKeys,
    weatherKeys,
    writeCustomKeys,
} from '../data/custom-key-resolvers';

type NamedLoad = MemoryKeyLoad & { names: string[] };

/**
 * A and C: values of a remote service, read in one batched call per
 * scope. No `filter`: a remote value is only known after the records
 * were read (D).
 */
class RemoteKeys implements MemoryKeyResolver {
    constructor(
        readonly serving: CustomKeyServing,
        readonly paths: string[],
        readonly service: WeatherService,
    ) {}

    has(key: ScopedKey) : boolean {
        return this.paths.includes(key.scope) && !!readCustomKeyName(this.serving, key.name);
    }

    planLoads(request: KeyLoadRequest) : NamedLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => this.paths.includes(scope))
            .map((read) => ({
                scope: read.scope,
                parentKey: 'id',
                names: read.names,
                read: (ids) => this.service.read(ids),
            }));
    }

    mount(entities: ObjectLiteral[], {
        load, 
        rows, 
        parentOf, 
    }: MemoryKeyLoaded<NamedLoad>) : void {
        const values = new Map(rows.map((row) => [String(row.user_id), row]));

        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, values.get(String(parentOf(entity))));
        }
    }
}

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

function createKeyResolvers(paths: string[], service: WeatherService) : MemoryKeyResolver[] {
    return [
        new RemoteKeys(temperatureKeys, paths, service),
        new RemoteKeys(weatherKeys, paths, service),
        new ComputedKeys(contactKeys, paths),
        new ComputedKeys(displayKeys, paths),
    ];
}

describe('custom key resolvers (memory)', () => {
    it.each(customKeyResolverCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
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

    it('applies a synchronous resolver synchronously, and refuses an asynchronous read there', () => {
        const service = createWeatherService();
        const keyResolvers = createKeyResolvers([''], service);
        const records = buildCustomKeyResolverRecords('users');

        expect(applyQuery(defineQuery({ fields: ['id', 'contact'] }), records, { keyResolvers }).data)
            .toEqual(records.map((record) => ({ id: record.id, contact: computeContactValues(record).contact })));

        expect(() => applyQuery(defineQuery({ fields: ['id', 'temperature'] }), records, { keyResolvers }))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:async-mount', issues: [] }));
    });

    it('reads the loads of a page at once', async () => {
        const started : string[] = [];
        const releases : (() => void)[] = [];
        const service = createWeatherService();
        const gated : WeatherService = {
            ...service,
            read: (ids) => {
                started.push(ids.join(','));

                return new Promise((resolve) => {
                    releases.push(() => resolve(service.read(ids)));
                });
            },
        };
        const keyResolvers = createKeyResolvers([''], gated);
        const output = applyQueryAsync(
            defineQuery({ fields: ['id', 'temperature', 'weather.humidity'] }),
            buildCustomKeyResolverRecords('users').slice(0, 2),
            { keyResolvers },
        );

        await Promise.resolve();

        // both remote reads run before either answered.
        expect(started).toEqual(['1,2', '1,2']);

        releases.forEach((release) => release());

        expect((await output).data).toEqual([
            {
                id: 1, 
                temperature: 27, 
                weather: { humidity: 13 }, 
            },
            {
                id: 2, 
                temperature: 14, 
                weather: { humidity: 26 }, 
            },
        ]);
    });

    it('refuses a load reading rows without a parent key', () => {
        const resolver : MemoryKeyResolver = {
            has: (key) => key.name === 'temperature',
            planLoads: () => [{ scope: '', read: () => [] }],
            mount: () => undefined,
        };

        expect(() => applyQuery(defineQuery({ fields: ['temperature'] }), [{ id: 1 }], { keyResolvers: [resolver] }))
            .toThrow(expect.objectContaining({ feature: 'key-load:parent-key' }));
    });
});
