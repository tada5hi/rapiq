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
import { eq } from '@rapiq/core';
import type {
    PrismaKeyLoad,
    PrismaKeyResolver,
} from '../../src';
import { PrismaAdapter, defineMetadata, keyRelationResolver } from '../../src';
import type { TestDatabase } from '../data/client';
import { createDatabase } from '../data/client';
import { keyValueDatamodel } from '../data/datamodel';
import type { User } from '../data/type';
import type { CustomKeyResolverCase, WeatherService } from '../../../adapter-memory/test/data/custom-key-resolvers';
import { keyResolverParityData } from '../../../adapter-memory/test/data/key-resolver-parity';
import {
    buildKeyConditionQuery,
    createKeyConditionResolvers,
    expectKeyConditionRefusal,
    keyConditionCases,
} from '../../../adapter-memory/test/data/key-conditions';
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

/**
 * The fields the prisma fixture carries beyond the conformance tables.
 */
const IGNORE = ['first_name', 'last_name', 'age', 'address', 'created_at', 'color', 'realm_id'];

describe('custom key resolvers (prisma)', () => {
    let database : TestDatabase;

    beforeAll(async () => {
        const records : User[] = customKeyResolverData.users.map((user) => ({
            ...user,
            first_name: `first-${user.id}`,
            last_name: `last-${user.id}`,
            age: 20 + user.id,
            address: null,
            created_at: null,
            realm: user.realm_id === null ? null : {
                id: user.realm_id,
                name: `realm-${user.realm_id}`,
                description: null,
            },
            items: [],
        }));

        database = await createDatabase(records);

        for (const item of customKeyResolverData.items) {
            await database.client.item.create({ data: item });
        }

        await database.client.userSetting.createMany({ data: keyResolverParityData.user_settings });
    }, 120_000);

    afterAll(async () => {
        await database.destroy();
    });

    const createAdapter = (
        root: CustomKeyResolverCase['root'],
        keyResolvers: KeyResolverMap<PrismaKeyResolver>,
        registration = createCustomKeyResolverSchema(root),
    ) => new PrismaAdapter({
        provider: database.provider,
        metadata: defineMetadata(keyValueDatamodel, root === 'users' ? 'User' : 'Item'),
        keyResolvers,
        ...registration,
    });

    it.each(customKeyResolverCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
        const service = createWeatherService();
        const run = async () => {
            // A, B and C declared on the schema, E in the adapter's map.
            const { keyResolvers, ...registration } = createDeclaredKeyResolvers(item.root, service);
            const { args, hydrate } = createAdapter(item.root, keyResolvers, registration)
                .execute(buildCustomKeyResolverQuery(item.input));
            const delegate = item.root === 'users' ? database.client.user : database.client.item;
            const records = await (delegate.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(args);

            await hydrate(records);

            return records;
        };

        if (!Array.isArray(item.expected)) {
            await expectCustomKeyRefusal(run, item.expected);

            return;
        }

        expect(projectCustomKeyRecords(await run(), item.root, IGNORE)).toEqual(item.expected);
        expect(service.sortedCalls()).toEqual(item.calls ?? []);
    });

    describe('the condition a key filter answers', () => {
        it.each(keyConditionCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
            const run = async () => {
                const { args } = createAdapter(item.root, createKeyConditionResolvers())
                    .execute(buildKeyConditionQuery(item), item.caseSensitive ? { caseSensitive: item.caseSensitive } : {});
                const delegate = item.root === 'users' ? database.client.user : database.client.item;
                const records = await (delegate.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(args);

                return records.map((record) => Number(record.id));
            };

            if (!Array.isArray(item.expected)) {
                await expectKeyConditionRefusal(run, item.expected);

                return;
            }

            // sqlite's equality never folds case.
            const exact = database.provider === 'sqlite' && item.expectedCaseSensitive;

            expect(await run()).toEqual(exact || item.expected);
        });
    });

    describe('runners', () => {
        const cases = [...customKeyResolverCases, ...customKeyResolverConditionCases];
        const createBoundAdapter = (root: CustomKeyResolverCase['root'], service: WeatherService) => new PrismaAdapter({
            model: root === 'users' ? database.client.user : database.client.item,
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, root === 'users' ? 'User' : 'Item'),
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

            expect(projectCustomKeyRecords(await run(), item.root, IGNORE)).toEqual(item.expected);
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

            expect(projectCustomKeyRecords(records, item.root, IGNORE)).toEqual(pageCustomKeyRecords(item.expected));
            // the matches before pagination
            expect(total).toBe(item.expected.length);
            expect(service.sortedCalls()).toEqual(pageCustomKeyCalls(item));
        });

        it('removes the operands of a level narrowed to a key reading nothing, the metadata naming no primary key', async () => {
            const metadata = defineMetadata(keyValueDatamodel, 'User');
            const adapter = new PrismaAdapter({
                model: database.client.user,
                provider: database.provider,
                metadata: Object.assign(Object.create(metadata), { getPrimaryKey: () => undefined }),
                keyResolvers: createCustomKeyResolvers(createWeatherService()),
                schema: 'user',
            });
            const item = customKeyResolverConditionCases.find((entry) => entry.id === 'F4')!;

            expect(projectCustomKeyRecords(await adapter.findMany<ObjectLiteral>(buildCustomKeyResolverQuery(item.input)), 'users', IGNORE))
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

            expect(projectCustomKeyRecords(await adapter.findMany<ObjectLiteral>(query), 'users', IGNORE)).toEqual(customKeyResolverData.users.map((user) => ({
                email: user.email,
                temperature: temperatureOf(user.id),
                contact: contactOf(user.email),
            })));
        });
    });

    describeMatrix(async (shape, kind, resolver) => {
        const adapter = new PrismaAdapter({
            model: shape.root === 'users' ? database.client.user : database.client.item,
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, shape.root === 'users' ? 'User' : 'Item'),
            keyResolvers: { user: [resolver || keyRelationResolver({ ...matrixSettings, relation: 'settings' })] },
            ...createCustomKeyResolverSchema(shape.root),
        });
        const base = { select: Object.fromEntries(MATRIX_BASE_COLUMNS.map((column) => [column, true])) };
        const records = await adapter.findMany<ObjectLiteral>(
            buildCustomKeyResolverQuery(shape.input(kind)),
            shape.id === 'base' ? { base } : {},
        );

        return projectCustomKeyRecords(records, shape.root, IGNORE);
    });

    it('selects the fields a load requires on a narrowed level, none on a level read whole', () => {
        const adapter = createAdapter('items', createCustomKeyResolvers(createWeatherService()));

        expect(adapter.execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.temperature', 'user.display'] })).args.select)
            .toEqual({ id: true, user: { select: { id: true, email: true } } });
        expect(adapter.execute(buildCustomKeyResolverQuery({ relations: ['user'] })).args)
            .toMatchObject({ include: { user: true } });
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
        const { args, hydrate } = createAdapter('users', createCustomKeyResolvers(flaky))
            .execute(buildCustomKeyResolverQuery({ fields: ['email', 'temperature'] }));
        const records = await (database.client.user.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(args);

        await expect(hydrate(records)).rejects.toThrow('remote down');

        // a caller answering the records anyway leaks no `id`.
        expect(records[0]).toEqual({ email: '1@example.com' });

        await hydrate(records);

        expect(records[0]).toEqual({ email: '1@example.com', temperature: temperatureOf(1) });
    });

    it('adds the fields a load requires to a root the caller\'s base narrows, without a fieldset', async () => {
        const read = async (base: Record<string, any>) => {
            const { args, hydrate } = createAdapter('users', createCustomKeyResolvers(createWeatherService()))
                .execute(buildCustomKeyResolverQuery({}), { base });
            const records = await (database.client.user.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(args);

            await hydrate(records);

            return projectCustomKeyRecords(records, 'users', IGNORE);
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

        expect(await read({ select: { id: true } }))
            .toEqual(customKeyResolverData.users.map((user) => ({ id: user.id, ...keys(user) })));
        // a field the base selects itself stays.
        expect(await read({ select: { id: true, email: true } }))
            .toEqual(customKeyResolverData.users.map((user) => ({
                id: user.id,
                email: user.email,
                ...keys(user),
            })));
        expect(await read({ omit: { email: true } })).toEqual(customKeyResolverData.users.map((user) => ({
            id: user.id,
            realm_id: user.realm_id,
            ...keys(user),
        })));
    });

    it('keeps every field of a relation picked whole next to a key of it', async () => {
        const read = async (adapter: PrismaAdapter, fields: string[]) => {
            const { args, hydrate } = adapter.execute(buildCustomKeyResolverQuery({ fields }));
            const records = await (database.client.item.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(args);

            await hydrate(records);

            return projectCustomKeyRecords(records, 'items', IGNORE);
        };
        const userOf = (id: number) => customKeyResolverData.users.find((user) => user.id === id)!;
        const metadata = defineMetadata(keyValueDatamodel, 'Item');
        // a metadata naming no primary key: a relation read whole needs none.
        const keyless = new PrismaAdapter({
            provider: database.provider,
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

    it('selects the primary key of a level narrowed to a key reading and requiring nothing', () => {
        const keyResolvers = () => createCustomKeyResolvers(createWeatherService());

        expect(createAdapter('users', keyResolvers()).execute(buildCustomKeyResolverQuery({ fields: ['revision'] })).args.select)
            .toEqual({ id: true });
        expect(createAdapter('items', keyResolvers()).execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.revision'] })).args.select)
            .toEqual({ id: true, user: { select: { id: true } } });
    });

    it('refuses such a level when the metadata names no primary key', () => {
        const metadata = defineMetadata(keyValueDatamodel, 'User');
        const adapter = new PrismaAdapter({
            provider: database.provider,
            metadata: Object.assign(Object.create(metadata), { getPrimaryKey: () => undefined }),
            keyResolvers: createCustomKeyResolvers(createWeatherService()),
            schema: 'user',
        });

        expect(() => adapter.execute(buildCustomKeyResolverQuery({ fields: ['revision'] })))
            .toThrow(expect.objectContaining({ feature: 'key-load:primary-key' }));
    });

    // a field of a relation, and a name with an escaped dot, which no
    // field of the records spells.
    it.each<[string, string, PrismaKeyLoad]>([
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
        const resolver : PrismaKeyResolver = {
            has: (key) => key.name === 'label',
            planLoads: () => [load],
            mount: () => undefined,
        };

        expect(() => createAdapter('users', { user: [resolver] }).execute(buildCustomKeyResolverQuery({ fields: ['id', 'label'] })))
            .toThrow(expect.objectContaining({ feature, issues: [] }));
    });

    it('refuses a resolver claiming a field of a model when the key is read', () => {
        // `email` is a scalar, `realm` a relation of every user.
        const shadow = () => ({ user: [new SeamKeys({ names: ['email', 'realm'] }, {}, () => ({}))] });
        const overlap = expect.objectContaining({ feature: 'key-resolver:overlap' });

        // constructing the adapter reads no key.
        const users = createAdapter('users', shadow());

        expect(() => users.execute(buildCustomKeyResolverQuery({ fields: ['id', 'email'] }))).toThrow(overlap);
        expect(() => users.execute(buildCustomKeyResolverQuery({ filters: eq('realm', null) }))).toThrow(overlap);
        expect(() => createAdapter('items', shadow()).execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.email'] })))
            .toThrow(overlap);
        // a key the model does not store stays the resolver's.
        expect(() => createAdapter('items', createCustomKeyResolvers(createWeatherService()))
            .execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.contact'] }))).not.toThrow();
    });

    it('binds every read to the schema of its query and its own resolvers', async () => {
        const service = createWeatherService();
        const temperature = createRemoteKeys(service)[0]!;
        const adapter = new PrismaAdapter({
            model: database.client.user,
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, 'User'),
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
        // the next read knows no `contact`: a field of no user.
        expect(adapter.execute(query).args.select).toEqual({ id: true, contact: true });

        // a read with resolvers but no schema information is refused as a
        // whole, whatever it names: a server configuration fault.
        const without = new PrismaAdapter({
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, 'User'),
            keyResolvers: { user: [temperature] },
        });

        expect(() => without.execute(buildCustomKeyResolverQuery({ fields: ['id'] })))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:schema', issues: [] }));
        // an empty map registers no resolver.
        expect(new PrismaAdapter({
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, 'User'),
            keyResolvers: {},
        })
            .execute(query).args.select).toEqual({
            id: true,
            temperature: true,
            contact: true,
        });
    });
});
