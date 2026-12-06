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
    KeyResolverMap,
    ObjectLiteral,
    SchemaKey,
} from '@rapiq/core';
import { defineKeyResolvers, eq } from '@rapiq/core';
import type {
    PrismaKeyContext,
    PrismaKeyFragment,
    PrismaKeyLoad,
    PrismaKeyLoaded,
    PrismaKeyResolver,
} from '../../src';
import { PrismaAdapter, defineMetadata, keyRelationResolver } from '../../src';
import type { TestDatabase } from '../data/client';
import { createDatabase } from '../data/client';
import { keyValueDatamodel } from '../data/datamodel';
import type { User } from '../data/type';
import type { CustomKeyResolverCase, CustomKeyServing, WeatherService } from '../../../adapter-memory/test/data/custom-key-resolvers';
import { keyResolverParityData } from '../../../adapter-memory/test/data/key-resolver-parity';
import { MATRIX_BASE_COLUMNS, describeMatrix, matrixSettings } from '../../../adapter-memory/test/data/key-resolver-matrix';
import {
    REVISION,
    buildCustomKeyResolverQuery,
    computeContactValues,
    contactKeys,
    contactOf,
    createCustomKeyResolverSchema,
    createRemoteKeys,
    createWeatherService,
    customKeyResolverCases,
    customKeyResolverConditionCases,
    customKeyResolverData,
    customKeyResolverPage,
    displayKeys,
    expectCustomKeyRefusal,
    pageCustomKeyCalls,
    pageCustomKeyRecords,
    planContactLeaf,
    projectCustomKeyRecords,
    readCustomKeyName,
    requireContactColumns,
    revisionKeys,
    selectCustomKeyRead,
    temperatureKeys,
    temperatureOf,
    weatherKeys,
    writeCustomKeys,
} from '../../../adapter-memory/test/data/custom-key-resolvers';

type NamedLoad = PrismaKeyLoad & { names: string[] };

/**
 * B: keys computed from the record's own fields, which a load requires;
 * a filter compares the field the key derives from.
 */
class ComputedKeys implements PrismaKeyResolver {
    constructor(readonly serving: CustomKeyServing) {}

    has(key: SchemaKey) : boolean {
        return !!readCustomKeyName(this.serving, key.name);
    }

    filter(key: SchemaKey, plan: ConditionPlan, context: PrismaKeyContext) : PrismaKeyFragment {
        const leaf = planContactLeaf(key, plan);

        if (typeof leaf.email === 'undefined') {
            return leaf.negated;
        }

        const path = context.path.length > 0 ? `${context.path}.email` : 'email';
        const where = { email: { equals: leaf.email, ...context.buildMode(path, leaf.caseFold, [leaf.email]) } };

        // `email` holds no null: NOT is the exact complement.
        return leaf.negated ? { NOT: where } : where;
    }

    planLoads(request: KeyLoadRequest) : NamedLoad[] {
        const names = selectCustomKeyRead(request, this.serving);

        return names.length > 0 ? [{ names, requires: requireContactColumns(names) }] : [];
    }

    mount(entities: ObjectLiteral[], { load }: PrismaKeyLoaded<NamedLoad>) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, computeContactValues(entity));
        }
    }
}

/**
 * E: the same value on every record, computed from nothing: its load
 * reads no rows and requires no column.
 */
class ConstantKeys implements PrismaKeyResolver {
    constructor(readonly serving: CustomKeyServing) {}

    has(key: SchemaKey) : boolean {
        return !!readCustomKeyName(this.serving, key.name);
    }

    planLoads(request: KeyLoadRequest) : NamedLoad[] {
        const names = selectCustomKeyRead(request, this.serving);

        return names.length > 0 ? [{ names }] : [];
    }

    mount(entities: ObjectLiteral[], { load }: PrismaKeyLoaded<NamedLoad>) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, { revision: REVISION });
        }
    }
}

/**
 * The resolvers of the user records, wherever a query reaches them.
 */
function createKeyResolvers(service: WeatherService) : KeyResolverMap<PrismaKeyResolver> {
    return defineKeyResolvers({
        user: [
            createRemoteKeys(temperatureKeys, service),
            createRemoteKeys(weatherKeys, service),
            new ComputedKeys(contactKeys),
            new ComputedKeys(displayKeys),
            new ConstantKeys(revisionKeys),
        ],
    });
}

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

    const createAdapter = (root: CustomKeyResolverCase['root'], keyResolvers: KeyResolverMap<PrismaKeyResolver>) => new PrismaAdapter({
        provider: database.provider,
        metadata: defineMetadata(keyValueDatamodel, root === 'users' ? 'User' : 'Item'),
        keyResolvers,
        ...createCustomKeyResolverSchema(root),
    });

    it.each(customKeyResolverCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
        const service = createWeatherService();
        const run = async () => {
            const { args, hydrate } = createAdapter(item.root, createKeyResolvers(service))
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

    describe('runners', () => {
        const cases = [...customKeyResolverCases, ...customKeyResolverConditionCases];
        const createBoundAdapter = (root: CustomKeyResolverCase['root'], service: WeatherService) => new PrismaAdapter({
            model: root === 'users' ? database.client.user : database.client.item,
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, root === 'users' ? 'User' : 'Item'),
            keyResolvers: createKeyResolvers(service),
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
                keyResolvers: createKeyResolvers(createWeatherService()),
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
        const adapter = createAdapter('items', createKeyResolvers(createWeatherService()));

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
        const { args, hydrate } = createAdapter('users', createKeyResolvers(flaky))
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
            const { args, hydrate } = createAdapter('users', createKeyResolvers(createWeatherService()))
                .execute(buildCustomKeyResolverQuery({}), { base });
            const records = await (database.client.user.findMany as (input: unknown) => Promise<ObjectLiteral[]>)(args);

            await hydrate(records);

            return projectCustomKeyRecords(records, 'users', IGNORE);
        };
        // the closed set of the root: every flat name.
        const keys = (user: { id: number, email: string }) => ({
            temperature: temperatureOf(user.id),
            contact: contactOf(user.email),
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
            keyResolvers: createKeyResolvers(createWeatherService()),
            ...createCustomKeyResolverSchema('items'),
        });

        expect(await read(createAdapter('items', createKeyResolvers(createWeatherService())), ['id', 'user', 'user.contact']))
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
        const keyResolvers = () => createKeyResolvers(createWeatherService());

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
            keyResolvers: createKeyResolvers(createWeatherService()),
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
        const shadow = () => ({ user: [new ComputedKeys({ names: ['email', 'realm'] })] });
        const overlap = expect.objectContaining({ feature: 'key-resolver:overlap' });

        // constructing the adapter reads no key.
        const users = createAdapter('users', shadow());

        expect(() => users.execute(buildCustomKeyResolverQuery({ fields: ['id', 'email'] }))).toThrow(overlap);
        expect(() => users.execute(buildCustomKeyResolverQuery({ filters: eq('realm', null) }))).toThrow(overlap);
        expect(() => createAdapter('items', shadow()).execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.email'] })))
            .toThrow(overlap);
        // a key the model does not store stays the resolver's.
        expect(() => createAdapter('items', createKeyResolvers(createWeatherService()))
            .execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.contact'] }))).not.toThrow();
    });

    it('refuses a key of a query without schema information, and serves it with the schema options', async () => {
        const query = buildCustomKeyResolverQuery({ fields: ['id', 'user.contact'] });
        const without = new PrismaAdapter({
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, 'Item'),
            keyResolvers: createKeyResolvers(createWeatherService()),
        });

        // a server configuration fault: no issue trace.
        expect(() => without.execute(query)).toThrow(expect.objectContaining({ feature: 'key-resolver:schema', issues: [] }));

        expect(createAdapter('items', createKeyResolvers(createWeatherService())).execute(query).args.select)
            .toEqual({ id: true, user: { select: { email: true } } });
    });

    it('serves no resolved key on a relation without a schema', () => {
        const { registry } = createCustomKeyResolverSchema('items');

        registry.drop('user');

        const { args } = new PrismaAdapter({
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, 'Item'),
            keyResolvers: createKeyResolvers(createWeatherService()),
            schema: 'item',
            registry,
        }).execute(buildCustomKeyResolverQuery({ fields: ['id', 'user.contact'] }));

        // a field of the user.
        expect(args.select).toEqual({ id: true, user: { select: { contact: true } } });
    });

    it('adds the resolvers of a read to the adapter\'s, for that read only', async () => {
        const service = createWeatherService();
        const adapter = new PrismaAdapter({
            model: database.client.user,
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, 'User'),
            keyResolvers: { user: [createRemoteKeys(temperatureKeys, service)] },
            schema: 'user',
        });
        const query = buildCustomKeyResolverQuery({ fields: ['id', 'temperature', 'contact'], filters: eq('id', 1) });
        const own = { keyResolvers: { user: [new ComputedKeys(contactKeys)] } };

        expect(await adapter.findMany(query, own)).toEqual([{
            id: 1, 
            temperature: temperatureOf(1), 
            contact: contactOf('1@example.com'), 
        }]);
        // the next read without them knows no `contact`: a field of the
        // model it is not.
        expect(adapter.execute(query).args.select).toEqual({ id: true, contact: true });
        // two resolvers of one key, one the adapter's, one the read's.
        expect(() => adapter.execute(query, { keyResolvers: { user: [createRemoteKeys(temperatureKeys, service)] } }))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:overlap' }));
    });
});
