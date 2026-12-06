/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    KeyResolverMap,
    ObjectLiteral,
} from '@rapiq/core';
import {
    SchemaRegistry,
    defineSchema,
    eq,
} from '@rapiq/core';
import type {
    DrizzleKeyLoad,
    DrizzleKeyResolver,
    FindManyConfig,
} from '../../src';
import { DrizzleAdapter, defineMetadata, keyRelationResolver } from '../../src';
import { createKeyValueEngine, keyValueDatamodel } from '../data/key-value';
import { keyResolverParityData } from '../../../adapter-memory/test/data/key-resolver-parity';
import {
    buildKeyConditionQuery,
    createKeyConditionResolvers,
    expectKeyConditionRefusal,
    keyConditionCases,
} from '../../../adapter-memory/test/data/key-conditions';
import type { CustomKeyResolverCase, WeatherService } from '../../../adapter-memory/test/data/custom-key-resolvers';
import { MATRIX_BASE_COLUMNS, describeMatrix, matrixSettings } from '../../../adapter-memory/test/data/key-resolver-matrix';
import {
    REVISION,
    SeamKeys,
    buildCustomKeyResolverQuery,
    contactKey,
    contactOf,
    createCustomKeyResolverSchema,
    createCustomKeyResolvers,
    createDeclaredKeyResolvers,
    createRemoteKeys,
    createWeatherService,
    customKeyResolverCases,
    customKeyResolverConditionCases,
    customKeyResolverData,
    customKeyResolverPage,
    expectCustomKeyRefusal,
    masterOf,
    pageCustomKeyCalls,
    pageCustomKeyRecords,
    projectCustomKeyRecords,
    temperatureOf,
} from '../../../adapter-memory/test/data/custom-key-resolvers';

describe('custom key resolvers (drizzle)', () => {
    const engine = createKeyValueEngine(keyResolverParityData);

    const createAdapter = (
        root: CustomKeyResolverCase['root'],
        keyResolvers: KeyResolverMap<DrizzleKeyResolver>,
        registration = createCustomKeyResolverSchema(root),
    ) => new DrizzleAdapter({
        provider: 'sqlite',
        metadata: defineMetadata(keyValueDatamodel, root),
        keyResolvers,
        ...registration,
    });

    it.each(customKeyResolverCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
        const service = createWeatherService();
        const run = async () => {
            // A, B and C declared on the schema, E in the adapter's map.
            const { keyResolvers, ...registration } = createDeclaredKeyResolvers(item.root, service);
            const { config, hydrate } = createAdapter(item.root, keyResolvers, registration)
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

    describe('the condition a key filter answers', () => {
        it.each(keyConditionCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
            const run = async () => {
                const { config } = createAdapter(item.root, createKeyConditionResolvers())
                    .execute(buildKeyConditionQuery(item), item.caseSensitive ? { caseSensitive: item.caseSensitive } : {});
                const records = await (engine.query[item.root].findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

                return records.map((record) => Number(record.id));
            };

            if (!Array.isArray(item.expected)) {
                await expectKeyConditionRefusal(run, item.expected);

                return;
            }

            // sqlite's equality never folds case.
            expect(await run()).toEqual(item.expectedCaseSensitive ?? item.expected);
        });
    });

    describe('runners', () => {
        const cases = [...customKeyResolverCases, ...customKeyResolverConditionCases];
        const createBoundAdapter = (root: CustomKeyResolverCase['root'], service: WeatherService) => new DrizzleAdapter({
            provider: 'sqlite',
            metadata: defineMetadata(keyValueDatamodel, root),
            model: engine.query[root],
            keyResolvers: createCustomKeyResolvers(service),
            ...createCustomKeyResolverSchema(root),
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
                keyResolvers: createCustomKeyResolvers(createWeatherService()),
                schema: 'user',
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

    describeMatrix(async (shape, kind, resolver) => {
        const adapter = new DrizzleAdapter({
            provider: 'sqlite',
            metadata: defineMetadata(keyValueDatamodel, shape.root),
            model: engine.query[shape.root],
            keyResolvers: { user: [resolver || keyRelationResolver({ ...matrixSettings, relation: 'settings' })] },
            ...createCustomKeyResolverSchema(shape.root),
        });
        const base = { columns: Object.fromEntries(MATRIX_BASE_COLUMNS.map((column) => [column, true])) };
        const records = await adapter.findMany<ObjectLiteral>(
            buildCustomKeyResolverQuery(shape.input(kind)),
            shape.id === 'base' ? { base } : {},
        );

        return projectCustomKeyRecords(records, shape.root);
    });

    it('selects the columns a load requires on a level narrowed by claimed keys alone', () => {
        const adapter = createAdapter('items', createCustomKeyResolvers(createWeatherService()));

        expect(adapter.execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.temperature', 'user.display'] })).config)
            .toMatchObject({ columns: { id: true }, with: { user: { columns: { id: true, email: true } } } });
    });

    it('adds the columns a load requires to a root the caller\'s base narrows, without a fieldset', async () => {
        const read = async (base: FindManyConfig) => {
            const { config, hydrate } = createAdapter('users', createCustomKeyResolvers(createWeatherService()))
                .execute(buildCustomKeyResolverQuery({}), { base });
            const records = await (engine.query.users.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

            await hydrate(records);

            return projectCustomKeyRecords(records, 'users');
        };
        // the closed set of the root: every flat name.
        const keys = (user: {
            id: number,
            email: string,
            realm_id: number | null
        }) => ({
            temperature: temperatureOf(user.id),
            contact: contactOf(user.email),
            isMaster: masterOf(user.realm_id),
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
            keyResolvers: createCustomKeyResolvers(createWeatherService()),
            ...createCustomKeyResolverSchema('items'),
        });

        expect(await read(createAdapter('items', createCustomKeyResolvers(createWeatherService())), ['id', 'user', 'user.contact']))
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
            has: (key) => key.name === 'code',
            planLoads: (request) => (request.keys.length > 0 ? [{ requires: ['toString'] }] : []),
            mount: (entities) => {
                for (const entity of entities) {
                    entity.code = entity.toString;
                }
            },
        };
        const { config, hydrate } = createAdapter('users', { user: [resolver] })
            .execute(buildCustomKeyResolverQuery({ fields: ['id', 'code'] }));
        const records : ObjectLiteral[] = [{ id: 1, toString: 'stored' }];

        expect(config.columns).toEqual({ id: true, toString: true });

        hydrate(records);

        expect(records).toEqual([{ id: 1, code: 'stored' }]);
        expect(Object.hasOwn(records[0]!, 'toString')).toBe(false);
    });

    it('keeps a column the caller\'s base selects, though a load requires it', async () => {
        const { config, hydrate } = createAdapter('users', createCustomKeyResolvers(createWeatherService()))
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
        const { config, hydrate } = createAdapter('users', createCustomKeyResolvers(flaky))
            .execute(buildCustomKeyResolverQuery({ fields: ['email', 'temperature'] }));
        const records = await (engine.query.users.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

        await expect(hydrate(records)).rejects.toThrow('remote down');

        // a caller answering the records anyway leaks no `id`.
        expect(records[0]).toEqual({ email: '1@example.com' });

        await hydrate(records);

        expect(records[0]).toEqual({ email: '1@example.com', temperature: temperatureOf(1) });
    });

    it('selects the primary key of a level narrowed to a key reading and requiring nothing', () => {
        const keyResolvers = () => createCustomKeyResolvers(createWeatherService());

        expect(createAdapter('users', keyResolvers()).execute(buildCustomKeyResolverQuery({ fields: ['revision'] })).config)
            .toMatchObject({ columns: { id: true } });
        expect(createAdapter('items', keyResolvers()).execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.revision'] })).config)
            .toMatchObject({ columns: { id: true }, with: { user: { columns: { id: true } } } });
    });

    it('refuses such a level when the metadata names no primary key', () => {
        const metadata = defineMetadata(keyValueDatamodel, 'users');
        const adapter = new DrizzleAdapter({
            provider: 'sqlite',
            metadata: Object.assign(Object.create(metadata), { getPrimaryKey: () => undefined }),
            keyResolvers: createCustomKeyResolvers(createWeatherService()),
            schema: 'user',
        });

        expect(() => adapter.execute(buildCustomKeyResolverQuery({ fields: ['revision'] })))
            .toThrow(expect.objectContaining({ feature: 'key-load:primary-key' }));
    });

    // a field of a relation, and a name with an escaped dot, which no
    // field of the records spells.
    it.each<[string, string, DrizzleKeyLoad]>([
        ['key-load:reference', 'realm.id', {
            reference: 'realm.id',
            fetch: async () => [],
        }],
        ['key-load:requires', 'realm.name', { requires: ['realm.name'] }],
        ['key-load:reference', 'a\\.b', {
            reference: 'a\\.b',
            fetch: async () => [],
        }],
        ['key-load:requires', 'a\\.b', { requires: ['a\\.b'] }],
    ])('refuses a load reading no plain field of its records when it is planned (%s, %s)', (feature, _key, load) => {
        const resolver : DrizzleKeyResolver = {
            has: (key) => key.name === 'label',
            planLoads: () => [load],
            mount: () => undefined,
        };

        expect(() => createAdapter('users', { user: [resolver] }).execute(buildCustomKeyResolverQuery({ fields: ['id', 'label'] })))
            .toThrow(expect.objectContaining({ feature, issues: [] }));
    });

    it('refuses a resolver claiming a column or a relation of a table when the key is read', () => {
        // `email` is a column, `realm` a relation of every user.
        const shadow = () => ({ user: [new SeamKeys({ names: ['email', 'realm'] }, {}, () => ({}))] });
        const overlap = expect.objectContaining({ feature: 'key-resolver:overlap' });

        // constructing the adapter reads no key.
        const users = createAdapter('users', shadow());

        expect(() => users.execute(buildCustomKeyResolverQuery({ fields: ['id', 'email'] }))).toThrow(overlap);
        expect(() => users.execute(buildCustomKeyResolverQuery({ filters: eq('realm', null) }))).toThrow(overlap);
        expect(() => createAdapter('items', shadow()).execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.email'] })))
            .toThrow(overlap);
    });

    it('refuses a resolver claiming a column on every relation path reaching its schema', () => {
        // the items of an item's user: a schema the root reaches again.
        const title : DrizzleKeyResolver = {
            has: (key) => key.name === 'title',
            planLoads: () => [],
            mount: () => undefined,
        };
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'item' }));
        registry.add(defineSchema({ name: 'user', schemaMapping: { items: 'item' } }));

        const adapter = new DrizzleAdapter({
            provider: 'sqlite',
            metadata: defineMetadata(keyValueDatamodel, 'items'),
            keyResolvers: { item: [title] },
            schema: 'item',
            registry,
        });

        expect(() => adapter.execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.items.title'] })))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:overlap' }));
    });

    it('binds every read to the schema of its query and its own resolvers', async () => {
        const service = createWeatherService();
        const temperature = createRemoteKeys(service)[0]!;
        const adapter = new DrizzleAdapter({
            provider: 'sqlite',
            metadata: defineMetadata(keyValueDatamodel, 'users'),
            model: engine.query.users,
            keyResolvers: { user: [temperature] },
            schema: 'user',
        });
        const query = buildCustomKeyResolverQuery({ fields: ['id', 'temperature', 'contact'], filters: eq('id', 1) });

        // the resolvers of a read serve that read only.
        expect(await adapter.findMany(query, { keyResolvers: { user: [contactKey] } })).toEqual([{
            id: 1,
            temperature: temperatureOf(1),
            contact: contactOf('1@example.com'),
        }]);
        // the next read knows no `contact`: a column of no user.
        expect(adapter.execute(query).config.columns).toEqual({ id: true, contact: true });

        // a read with resolvers but no schema information is refused as a
        // whole, whatever it names: a server configuration fault.
        const without = new DrizzleAdapter({
            provider: 'sqlite',
            metadata: defineMetadata(keyValueDatamodel, 'users'),
            keyResolvers: { user: [temperature] },
        });

        expect(() => without.execute(buildCustomKeyResolverQuery({ fields: ['id'] })))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:schema', issues: [] }));
        // an empty map registers no resolver.
        expect(new DrizzleAdapter({
            provider: 'sqlite',
            metadata: defineMetadata(keyValueDatamodel, 'users'),
            keyResolvers: {},
        })
            .execute(query).config.columns).toEqual({
            id: true,
            temperature: true,
            contact: true,
        });
    });
});
