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
import type {
    DrizzleKeyContext,
    DrizzleKeyFragment,
    DrizzleKeyLoad,
    DrizzleKeyLoaded,
    DrizzleKeyResolver,
} from '../../src';
import { DrizzleAdapter, defineMetadata } from '../../src';
import { createKeyValueEngine, keyValueDatamodel } from '../data/key-value';
import { keyResolverParityData } from '../../../adapter-memory/test/data/key-resolver-parity';
import type { CustomKeyResolverCase, CustomKeyServing, WeatherService } from '../../../adapter-memory/test/data/custom-key-resolvers';
import {
    buildCustomKeyResolverQuery,
    computeContactValues,
    contactKeys,
    createWeatherService,
    customKeyResolverCases,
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
} from '../../../adapter-memory/test/data/custom-key-resolvers';

type NamedLoad = DrizzleKeyLoad & { names: string[] };

/**
 * A and C: values of a remote service, fetched in the mount for the ids
 * of the records of a scope (one batched call per scope), which the
 * load requires. No `filter`: drizzle cannot read a remote value (D).
 */
class RemoteKeys implements DrizzleKeyResolver {
    constructor(
        readonly serving: CustomKeyServing,
        readonly service: WeatherService,
    ) {}

    has(key: ScopedKey, context: DrizzleKeyContext) : boolean {
        return !!readCustomKeyName(this.serving, key.name) && context.ownerOf(key.scope) === 'users';
    }

    planLoads(request: KeyLoadRequest, context: DrizzleKeyContext) : NamedLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => context.ownerOf(scope) === 'users')
            .map((read) => ({
                scope: read.scope, 
                names: read.names, 
                requires: ['id'], 
            }));
    }

    async mount(entities: ObjectLiteral[], { load }: DrizzleKeyLoaded<NamedLoad>) : Promise<void> {
        const ids = [...new Set(entities.map((entity) => entity.id))];
        const values = new Map((await this.service.read(ids)).map((row) => [String(row.user_id), row]));

        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, values.get(String(entity.id)));
        }
    }
}

/**
 * B: keys computed from the record's own columns, which a load requires;
 * a filter compares the column the key derives from.
 */
class ComputedKeys implements DrizzleKeyResolver {
    constructor(readonly serving: CustomKeyServing) {}

    has(key: ScopedKey, context: DrizzleKeyContext) : boolean {
        return !!readCustomKeyName(this.serving, key.name) && context.ownerOf(key.scope) === 'users';
    }

    filter(key: ScopedKey, plan: ConditionPlan, context: DrizzleKeyContext) : DrizzleKeyFragment {
        const leaf = planContactLeaf(key, plan);

        if (typeof leaf.email === 'undefined') {
            return leaf.negated;
        }

        const path = key.scope.length > 0 ? `${key.scope}.email` : 'email';
        const where = { email: context.buildEquality(path, leaf.email, leaf.caseFold) };

        // `email` holds no null: NOT is the exact complement.
        return leaf.negated ? { NOT: where } : where;
    }

    planLoads(request: KeyLoadRequest, context: DrizzleKeyContext) : NamedLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => context.ownerOf(scope) === 'users')
            .map((read) => ({
                scope: read.scope, 
                names: read.names, 
                requires: requireContactColumns(read.names), 
            }));
    }

    mount(entities: ObjectLiteral[], { load }: DrizzleKeyLoaded<NamedLoad>) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, computeContactValues(entity));
        }
    }
}

function createKeyResolvers(service: WeatherService) : DrizzleKeyResolver[] {
    return [
        new RemoteKeys(temperatureKeys, service),
        new RemoteKeys(weatherKeys, service),
        new ComputedKeys(contactKeys),
        new ComputedKeys(displayKeys),
    ];
}

describe('custom key resolvers (drizzle)', () => {
    const engine = createKeyValueEngine(keyResolverParityData);

    const createAdapter = (root: CustomKeyResolverCase['root'], keyResolvers: DrizzleKeyResolver[]) => new DrizzleAdapter({
        provider: 'sqlite',
        metadata: defineMetadata(keyValueDatamodel, root),
        keyResolvers,
    });

    it.each(customKeyResolverCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
        const service = createWeatherService();
        const run = async () => {
            const { config, hydrate } = createAdapter(item.root, createKeyResolvers(service))
                .execute(buildCustomKeyResolverQuery(item.input));
            const records = await (engine.query[item.root].findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

            await hydrate(records);

            return records;
        };

        if (!Array.isArray(item.expected)) {
            await expectCustomKeyRefusal(run, item.expected);

            return;
        }

        expect(projectCustomKeyRecords(await run(), item.root)).toEqual(item.expected);
        expect(service.sortedCalls()).toEqual(item.calls ?? []);
    });

    it('selects the columns a load requires on a level narrowed by claimed keys alone', () => {
        const adapter = createAdapter('items', createKeyResolvers(createWeatherService()));

        expect(adapter.execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.temperature', 'user.display'] })).config)
            .toMatchObject({ columns: { id: true }, with: { user: { columns: { id: true, email: true } } } });
    });

    it('keeps a column the caller\'s base selects, though a load requires it', async () => {
        const { config, hydrate } = createAdapter('users', createKeyResolvers(createWeatherService()))
            .execute(buildCustomKeyResolverQuery({ fields: ['id', 'contact'] }), { base: { columns: { email: true } } });
        const records = await (engine.query.users.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

        await hydrate(records);

        expect(records[0]).toEqual({
            id: 1, 
            email: '1@example.com', 
            contact: 'mailto:1@example.com', 
        });
    });

    it('refuses a resolver claiming a column of its table when the adapter is constructed', () => {
        expect(() => createAdapter('items', [new ComputedKeys({ names: ['email'] })]))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:overlap' }));
    });
});
