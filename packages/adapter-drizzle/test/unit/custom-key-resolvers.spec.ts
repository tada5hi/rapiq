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
import { eq } from '@rapiq/core';
import type {
    DrizzleKeyContext,
    DrizzleKeyFragment,
    DrizzleKeyLoad,
    DrizzleKeyLoaded,
    DrizzleKeyResolver,
    FindManyConfig,
} from '../../src';
import { DrizzleAdapter, defineMetadata, keyRelationResolver } from '../../src';
import { createKeyValueEngine, keyValueDatamodel } from '../data/key-value';
import { keyResolverParityData } from '../../../adapter-memory/test/data/key-resolver-parity';
import type { CustomKeyResolverCase, CustomKeyServing, WeatherService } from '../../../adapter-memory/test/data/custom-key-resolvers';
import type { MatrixKind, MatrixShape } from '../../../adapter-memory/test/data/key-resolver-matrix';
import {
    buildMatrixCells,
    createMatrixResolver,
    matrixSettings,
    runMatrixOracle,
} from '../../../adapter-memory/test/data/key-resolver-matrix';
import {
    REVISION,
    RemoteKeys,
    buildCustomKeyResolverQuery,
    computeContactValues,
    contactKeys,
    contactOf,
    createWeatherService,
    customKeyResolverCases,
    customKeyResolverConditionCases,
    customKeyResolverData,
    customKeyResolverPage,
    customKeyResolverPaths,
    displayKeys,
    expectCustomKeyRefusal,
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
} from '../../../adapter-memory/test/data/custom-key-resolvers';

type NamedLoad = DrizzleKeyLoad & { names: string[] };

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

/**
 * E: the same value on every record, computed from nothing: its load
 * reads no rows and requires no column.
 */
class ConstantKeys implements DrizzleKeyResolver {
    constructor(readonly serving: CustomKeyServing) {}

    has(key: ScopedKey, context: DrizzleKeyContext) : boolean {
        return !!readCustomKeyName(this.serving, key.name) && context.ownerOf(key.scope) === 'users';
    }

    planLoads(request: KeyLoadRequest, context: DrizzleKeyContext) : NamedLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => context.ownerOf(scope) === 'users')
            .map((read) => ({ scope: read.scope, names: read.names }));
    }

    mount(entities: ObjectLiteral[], { load }: DrizzleKeyLoaded<NamedLoad>) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, { revision: REVISION });
        }
    }
}

function createKeyResolvers(root: CustomKeyResolverCase['root'], service: WeatherService) : DrizzleKeyResolver[] {
    return [
        new RemoteKeys(temperatureKeys, customKeyResolverPaths[root], service),
        new RemoteKeys(weatherKeys, customKeyResolverPaths[root], service),
        new ComputedKeys(contactKeys),
        new ComputedKeys(displayKeys),
        new ConstantKeys(revisionKeys),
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
            const { config, hydrate } = createAdapter(item.root, createKeyResolvers(item.root, service))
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

    describe('runners', () => {
        const cases = [...customKeyResolverCases, ...customKeyResolverConditionCases];
        const createBoundAdapter = (root: CustomKeyResolverCase['root'], service: WeatherService) => new DrizzleAdapter({
            provider: 'sqlite',
            metadata: defineMetadata(keyValueDatamodel, root),
            model: engine.query[root],
            keyResolvers: createKeyResolvers(root, service),
        });

        it.each(cases.map((item) => [item.id, item.label, item] as const))('%s: %s (findMany)', async (_id, _label, item) => {
            const service = createWeatherService();
            const run = () => createBoundAdapter(item.root, service).findMany<ObjectLiteral>(buildCustomKeyResolverQuery(item.input));

            if (!Array.isArray(item.expected)) {
                await expectCustomKeyRefusal(run, item.expected);

                return;
            }

            expect(projectCustomKeyRecords(await run(), item.root)).toEqual(item.expected);
            expect(service.sortedCalls()).toEqual(item.calls ?? []);
        });

        it.each(cases.map((item) => [item.id, item.label, item] as const))('%s: %s (findManyAndCount, a page)', async (_id, _label, item) => {
            const service = createWeatherService();
            const run = () => createBoundAdapter(item.root, service)
                .findManyAndCount<ObjectLiteral>(buildCustomKeyResolverQuery(item.input, customKeyResolverPage));

            if (!Array.isArray(item.expected)) {
                await expectCustomKeyRefusal(run, item.expected);

                return;
            }

            const [records, total] = await run();

            expect(projectCustomKeyRecords(records, item.root)).toEqual(pageCustomKeyRecords(item.expected));
            // the matches before pagination
            expect(total).toBe(item.expected.length);
            expect(service.sortedCalls()).toEqual(pageCustomKeyCalls(item));
        });


        it('removes the operands of a level narrowed to a key reading nothing, the metadata naming no primary key', async () => {
            const metadata = defineMetadata(keyValueDatamodel, 'users');
            const adapter = new DrizzleAdapter({
                provider: 'sqlite',
                metadata: Object.assign(Object.create(metadata), { getPrimaryKey: () => undefined }),
                model: engine.query.users,
                keyResolvers: createKeyResolvers('users', createWeatherService()),
            });
            const item = customKeyResolverConditionCases.find((entry) => entry.id === 'F4')!;

            expect(projectCustomKeyRecords(await adapter.findMany<ObjectLiteral>(buildCustomKeyResolverQuery(item.input)), 'users'))
                .toEqual(item.expected);
        });

        it('answers the call after a failed fetch', async () => {
            const service = createWeatherService();
            let failures = 1;
            const flaky : WeatherService = {
                ...service,
                read: async (ids) => {
                    if (failures-- > 0) {
                        throw new Error('remote down');
                    }

                    return service.read(ids);
                },
            };
            const adapter = createBoundAdapter('users', flaky);
            const query = buildCustomKeyResolverQuery({ fields: ['email', 'temperature', 'contact'] });

            await expect(adapter.findMany(query)).rejects.toThrow('remote down');

            expect(projectCustomKeyRecords(await adapter.findMany<ObjectLiteral>(query), 'users')).toEqual(customKeyResolverData.users.map((user) => ({
                email: user.email,
                temperature: temperatureOf(user.id),
                contact: contactOf(user.email),
            })));
        });
    });

    describe('projection matrix', () => {
        const cells = buildMatrixCells([]);

        const run = async (shape: MatrixShape, kind: MatrixKind) => {
            const created = createMatrixResolver(kind.id, customKeyResolverPaths[shape.root]);
            const adapter = new DrizzleAdapter({
                provider: 'sqlite',
                metadata: defineMetadata(keyValueDatamodel, shape.root),
                model: engine.query[shape.root],
                keyResolvers: [created ? created.resolver : keyRelationResolver({
                    ...matrixSettings, 
                    owner: 'users', 
                    relation: 'settings', 
                })],
            });
            const records = await adapter.findMany<ObjectLiteral>(
                buildCustomKeyResolverQuery(shape.input(kind)),
                shape.id === 'base' ? { base: { columns: { id: true } } } : {},
            );

            return { records: projectCustomKeyRecords(records, shape.root), calls: created ? created.calls : [] };
        };

        it.each(cells.filter((cell) => !cell.skip).map((cell) => [cell.name, cell] as const))('%s', async (_name, { shape, kind }) => {
            const oracle = await runMatrixOracle(shape, kind);

            expect(await run(shape, kind)).toEqual(oracle);
        });

        it.skip.each(cells.filter((cell) => cell.skip).map((cell) => [cell.name, cell.skip] as const))('%s (skipped: %s)', () => undefined);
    });

    it('selects the columns a load requires on a level narrowed by claimed keys alone', () => {
        const adapter = createAdapter('items', createKeyResolvers('items', createWeatherService()));

        expect(adapter.execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.temperature', 'user.display'] })).config)
            .toMatchObject({ columns: { id: true }, with: { user: { columns: { id: true, email: true } } } });
    });

    it('adds the columns a load requires to a root the caller\'s base narrows, without a fieldset', async () => {
        const read = async (base: FindManyConfig) => {
            const { config, hydrate } = createAdapter('users', createKeyResolvers('users', createWeatherService()))
                .execute(buildCustomKeyResolverQuery({}), { base });
            const records = await (engine.query.users.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

            await hydrate(records);

            return projectCustomKeyRecords(records, 'users');
        };
        // the closed set of the root: every flat name.
        const keys = (user: { id: number, email: string }) => ({
            temperature: temperatureOf(user.id),
            contact: contactOf(user.email),
            revision: REVISION,
        });

        expect(await read({ columns: { id: true } }))
            .toEqual(customKeyResolverData.users.map((user) => ({ id: user.id, ...keys(user) })));
        // a column the base selects itself stays.
        expect(await read({ columns: { id: true, email: true } }))
            .toEqual(customKeyResolverData.users.map((user) => ({
                id: user.id,
                email: user.email,
                ...keys(user),
            })));
        // an exclusive base stops excluding it, and every other column stays.
        expect(await read({ columns: { email: false } })).toEqual(customKeyResolverData.users.map((user) => ({
            id: user.id,
            realm_id: user.realm_id,
            ...keys(user),
        })));
    });

    it('keeps every column of a relation picked whole next to a key of it', async () => {
        const read = async (adapter: DrizzleAdapter, fields: string[]) => {
            const { config, hydrate } = adapter.execute(buildCustomKeyResolverQuery({ fields }));
            const records = await (engine.query.items.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

            await hydrate(records);

            return projectCustomKeyRecords(records, 'items');
        };
        const userOf = (id: number) => customKeyResolverData.users.find((user) => user.id === id)!;
        const metadata = defineMetadata(keyValueDatamodel, 'items');
        // a metadata naming no primary key: a relation read whole needs none.
        const keyless = new DrizzleAdapter({
            provider: 'sqlite',
            metadata: Object.assign(Object.create(metadata), { getPrimaryKey: () => undefined }),
            keyResolvers: createKeyResolvers('items', createWeatherService()),
        });

        expect(await read(createAdapter('items', createKeyResolvers('items', createWeatherService())), ['id', 'user', 'user.contact']))
            .toEqual(customKeyResolverData.items.map((item) => ({
                id: item.id,
                user: { ...userOf(item.user_id), contact: contactOf(userOf(item.user_id).email) },
            })));
        expect(await read(keyless, ['id', 'user', 'user.revision'])).toEqual(customKeyResolverData.items.map((item) => ({
            id: item.id,
            user: { ...userOf(item.user_id), revision: REVISION },
        })));
    });

    it('selects a required column named like an inherited member, and drops it after the loads', () => {
        const resolver : DrizzleKeyResolver = {
            has: (key) => key.scope === '' && key.name === 'code',
            planLoads: (request) => (request.keys.length > 0 ? [{ scope: '', requires: ['toString'] }] : []),
            mount: (entities) => {
                for (const entity of entities) {
                    entity.code = entity.toString;
                }
            },
        };
        const { config, hydrate } = createAdapter('users', [resolver])
            .execute(buildCustomKeyResolverQuery({ fields: ['id', 'code'] }));
        const records : ObjectLiteral[] = [{ id: 1, toString: 'stored' }];

        expect(config.columns).toEqual({ id: true, toString: true });

        hydrate(records);

        expect(records).toEqual([{ id: 1, code: 'stored' }]);
        expect(Object.hasOwn(records[0]!, 'toString')).toBe(false);
    });

    it('keeps a column the caller\'s base selects, though a load requires it', async () => {
        const { config, hydrate } = createAdapter('users', createKeyResolvers('users', createWeatherService()))
            .execute(buildCustomKeyResolverQuery({ fields: ['id', 'contact'] }), { base: { columns: { email: true } } });
        const records = await (engine.query.users.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

        await hydrate(records);

        expect(records[0]).toEqual({
            id: 1,
            email: '1@example.com',
            contact: 'mailto:1@example.com',
        });
    });

    it('drops the reference when a read fails, and puts it back for the retry', async () => {
        const service = createWeatherService();
        let failures = 1;
        const flaky : WeatherService = {
            ...service,
            read: async (ids) => {
                if (failures-- > 0) {
                    throw new Error('remote down');
                }

                return service.read(ids);
            },
        };
        const { config, hydrate } = createAdapter('users', createKeyResolvers('users', flaky))
            .execute(buildCustomKeyResolverQuery({ fields: ['email', 'temperature'] }));
        const records = await (engine.query.users.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

        await expect(hydrate(records)).rejects.toThrow('remote down');

        // a caller answering the records anyway leaks no `id`.
        expect(records[0]).toEqual({ email: '1@example.com' });

        await hydrate(records);

        expect(records[0]).toEqual({ email: '1@example.com', temperature: temperatureOf(1) });
    });

    it('selects the primary key of a level narrowed to a key reading and requiring nothing', () => {
        const keyResolvers = (root: CustomKeyResolverCase['root']) => createKeyResolvers(root, createWeatherService());

        expect(createAdapter('users', keyResolvers('users')).execute(buildCustomKeyResolverQuery({ fields: ['revision'] })).config)
            .toMatchObject({ columns: { id: true } });
        expect(createAdapter('items', keyResolvers('items')).execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.revision'] })).config)
            .toMatchObject({ columns: { id: true }, with: { user: { columns: { id: true } } } });
    });

    it('refuses such a level when the metadata names no primary key', () => {
        const metadata = defineMetadata(keyValueDatamodel, 'users');
        const adapter = new DrizzleAdapter({
            provider: 'sqlite',
            metadata: Object.assign(Object.create(metadata), { getPrimaryKey: () => undefined }),
            keyResolvers: createKeyResolvers('users', createWeatherService()),
        });

        expect(() => adapter.execute(buildCustomKeyResolverQuery({ fields: ['revision'] })))
            .toThrow(expect.objectContaining({ feature: 'key-load:primary-key' }));
    });

    it.each<[string, DrizzleKeyLoad]>([
        ['key-load:reference', {
            scope: '',
            reference: 'realm.id',
            fetch: async () => [],
        }],
        ['key-load:requires', { scope: '', requires: ['realm.name'] }],
    ])('refuses a load reading a field of a relation when it is planned (%s)', (feature, load) => {
        const resolver : DrizzleKeyResolver = {
            has: (key) => key.scope === '' && key.name === 'label',
            planLoads: () => [load],
            mount: () => undefined,
        };

        expect(() => createAdapter('users', [resolver]).execute(buildCustomKeyResolverQuery({ fields: ['id', 'label'] })))
            .toThrow(expect.objectContaining({ feature, issues: [] }));
    });

    it('refuses a resolver claiming a column or a relation of a table when the key is read', () => {
        // `email` is a column, `realm` a relation of every user.
        const shadow = () => [new ComputedKeys({ names: ['email', 'realm'] })];
        const overlap = expect.objectContaining({ feature: 'key-resolver:overlap' });

        // constructing the adapter reads no key.
        const users = createAdapter('users', shadow());

        expect(() => users.execute(buildCustomKeyResolverQuery({ fields: ['id', 'email'] }))).toThrow(overlap);
        expect(() => users.execute(buildCustomKeyResolverQuery({ filters: eq('realm', null) }))).toThrow(overlap);
        expect(() => createAdapter('items', shadow()).execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.email'] })))
            .toThrow(overlap);
    });

    it('refuses a resolver claiming a column on every relation path reaching its table', () => {
        // the items of an item's user: a table the root reaches again.
        const title : DrizzleKeyResolver = {
            has: (key) => key.scope === 'user.items' && key.name === 'title',
            planLoads: () => [],
            mount: () => undefined,
        };

        expect(() => createAdapter('items', [title]).execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.items.title'] })))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:overlap' }));
    });
});
