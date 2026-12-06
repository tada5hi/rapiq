/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import type {
    ConditionPlan,
    IQuery,
    KeyLoadRequest,
    KeyResolverMap,
    ObjectLiteral,
    SchemaKey,
} from '@rapiq/core';
import { defineKeyResolvers, defineQuery, eq } from '@rapiq/core';
import { applyQueryAsync } from '@rapiq/adapter-memory';
import type { SqlKeyFragment } from '@rapiq/adapter-sql';
import { SimpleParser } from '@rapiq/parser-simple';
import type { DataSource, DataSourceOptions } from 'typeorm';
import type {
    TypeormKeyContext,
    TypeormKeyLoad,
    TypeormKeyLoaded,
    TypeormKeyResolver,
} from '../../src';
import { TypeormAdapter, keyTableResolver } from '../../src';
import {
    ParityItem,
    ParityRealm,
    ParityUser,
    ParityUserAttribute,
    ParityUserSetting,
} from '../data/entity/parity';
import { Badge } from '../data/entity/account';
import { createDataSource, createDataSourceOptions } from '../data/factory';
import type { CustomKeyResolverCase, CustomKeyServing, WeatherService } from '../../../adapter-memory/test/data/custom-key-resolvers';
import { keyResolverParityData } from '../../../adapter-memory/test/data/key-resolver-parity';
import { MATRIX_BASE_COLUMNS, describeMatrix, matrixSettings } from '../../../adapter-memory/test/data/key-resolver-matrix';
import {
    REVISION,
    SeamKeys,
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

type NamedLoad = TypeormKeyLoad & { names: string[] };

/**
 * B: keys computed from the entity's own columns, which a load requires
 * and never reads; a filter compares the column the key derives from.
 */
class ComputedKeys implements TypeormKeyResolver {
    constructor(readonly serving: CustomKeyServing) {}

    has(key: SchemaKey) : boolean {
        return !!readCustomKeyName(this.serving, key.name);
    }

    filter(key: SchemaKey, plan: ConditionPlan, context: TypeormKeyContext) : SqlKeyFragment {
        const leaf = planContactLeaf(key, plan);

        if (typeof leaf.email === 'undefined') {
            return [leaf.negated ? '1 = 1' : '1 = 0', []];
        }

        const { filters } = context;
        const field = filters.buildField(context.path.length > 0 ? `${context.path}.email` : 'email');
        const placeholder = filters.buildParamPlaceholder();
        const sql = leaf.caseFold ?
            `${filters.caseFold(field)} = ${filters.caseFold(placeholder)}` :
            `${field} = ${placeholder}`;

        // the null-inclusive complement: a user a left join misses is kept.
        return [leaf.negated ? `case when ${sql} then 1 else 0 end = 0` : sql, [leaf.email]];
    }

    planLoads(request: KeyLoadRequest) : NamedLoad[] {
        const names = selectCustomKeyRead(request, this.serving);

        return names.length > 0 ? [{ names, requires: requireContactColumns(names) }] : [];
    }

    mount(entities: ObjectLiteral[], { load }: TypeormKeyLoaded<NamedLoad>) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, computeContactValues(entity));
        }
    }
}

/**
 * E: the same value on every record, computed from nothing: its load
 * reads no rows and requires no column.
 */
class ConstantKeys implements TypeormKeyResolver {
    constructor(readonly serving: CustomKeyServing) {}

    has(key: SchemaKey) : boolean {
        return !!readCustomKeyName(this.serving, key.name);
    }

    planLoads(request: KeyLoadRequest) : NamedLoad[] {
        const names = selectCustomKeyRead(request, this.serving);

        return names.length > 0 ? [{ names }] : [];
    }

    mount(entities: ObjectLiteral[], { load }: TypeormKeyLoaded<NamedLoad>) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, { revision: REVISION });
        }
    }
}

/**
 * The resolvers of the user records, wherever a query reaches them.
 */
function createKeyResolvers(service: WeatherService) : KeyResolverMap<TypeormKeyResolver> {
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
 * An include the fieldset narrows selects the requested columns plus the
 * relation's primary key (the documented include projection): drop the
 * `id` of an included user the fields name keys of but not its `id`. A
 * relation joined only for a load keeps nothing of it.
 */
function dropIncludeKeys(records: ObjectLiteral[], input: CustomKeyResolverCase['input']) : ObjectLiteral[] {
    const fields = input.fields || [];
    const included = (input.relations || []).includes('user');
    const narrowed = fields.some((name) => name.startsWith('user.'));

    if (!included || !narrowed || fields.includes('user.id')) {
        return records;
    }

    return records.map((record) => {
        if (!record.user) {
            return record;
        }

        const { id: _id, ...user } = record.user;

        return { ...record, user };
    });
}

describe('custom key resolvers (typeorm)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            entities: [ParityRealm, ParityUser, ParityItem, ParityUserSetting, ParityUserAttribute, Badge],
        } as DataSourceOptions);
        await dataSource.initialize();
        await dataSource.synchronize();

        await dataSource.getRepository(ParityRealm).save(
            [...new Set(customKeyResolverData.users.map((user) => user.realm_id))]
                .filter((id) => id !== null)
                .map((id) => ({ id, name: `realm-${id}` })),
        );
        await dataSource.getRepository(ParityUser).save(customKeyResolverData.users);
        await dataSource.getRepository(ParityItem).save(customKeyResolverData.items);
        await dataSource.getRepository(ParityUserSetting).save(keyResolverParityData.user_settings);
        await dataSource.getRepository(Badge).save([
            { identity: { id: 'b1' }, label: 'one' },
            { identity: { id: 'b2' }, label: 'two' },
        ]);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const createQueryBuilder = (root: CustomKeyResolverCase['root']) => (root === 'users' ?
        dataSource.getRepository(ParityUser).createQueryBuilder('users') :
        dataSource.getRepository(ParityItem).createQueryBuilder('items'));

    const execute = async (
        root: CustomKeyResolverCase['root'],
        query: IQuery,
        keyResolvers: KeyResolverMap<TypeormKeyResolver>,
        options: { hydrationMode?: 'full' | 'key' } = {},
    ) => {
        const queryBuilder = createQueryBuilder(root);
        const adapter = new TypeormAdapter({
            queryBuilder,
            keyResolvers,
            ...createCustomKeyResolverSchema(root),
            ...(options.hydrationMode ? { relations: { hydrationMode: options.hydrationMode } } : {}),
        });
        const { hydrate } = adapter.execute(query);
        const entities = await queryBuilder.getMany() as ObjectLiteral[];

        await hydrate(entities);

        return JSON.parse(JSON.stringify(entities)) as ObjectLiteral[];
    };

    it.each(customKeyResolverCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
        const service = createWeatherService();
        const run = () => execute(item.root, buildCustomKeyResolverQuery(item.input), createKeyResolvers(service));

        if (!Array.isArray(item.expected)) {
            await expectCustomKeyRefusal(run, item.expected);

            return;
        }

        // a relation's reference appended for a load is dropped again.
        expect(dropIncludeKeys(projectCustomKeyRecords(await run(), item.root), item.input)).toEqual(item.expected);
        expect(service.sortedCalls()).toEqual(item.calls ?? []);
    });

    describe('runners', () => {
        const cases = [...customKeyResolverCases, ...customKeyResolverConditionCases];
        const createAdapter = (root: CustomKeyResolverCase['root'], service: WeatherService) => new TypeormAdapter({
            queryBuilder: createQueryBuilder(root),
            keyResolvers: createKeyResolvers(service),
            ...createCustomKeyResolverSchema(root),
        });
        const serialize = (records: ObjectLiteral[]) => JSON.parse(JSON.stringify(records)) as ObjectLiteral[];

        it.each(cases.map((item) => [item.id, item.label, item] as const))('%s: %s (findMany)', async (_id, _label, item) => {
            const service = createWeatherService();
            const run = () => createAdapter(item.root, service).findMany(buildCustomKeyResolverQuery(item.input));

            if (!Array.isArray(item.expected)) {
                await expectCustomKeyRefusal(run, item.expected);

                return;
            }

            expect(dropIncludeKeys(projectCustomKeyRecords(serialize(await run()), item.root), item.input)).toEqual(item.expected);
            expect(service.sortedCalls()).toEqual(item.calls ?? []);
        });

        it.each(cases.map((item) => [item.id, item.label, item] as const))('%s: %s (findManyAndCount, a page)', async (_id, _label, item) => {
            const service = createWeatherService();
            const run = () => createAdapter(item.root, service)
                .findManyAndCount(buildCustomKeyResolverQuery(item.input, customKeyResolverPage));

            if (!Array.isArray(item.expected)) {
                await expectCustomKeyRefusal(run, item.expected);

                return;
            }

            const [records, total] = await run();

            expect(dropIncludeKeys(projectCustomKeyRecords(serialize(records), item.root), item.input))
                .toEqual(pageCustomKeyRecords(item.expected));
            // the matches before pagination
            expect(total).toBe(item.expected.length);
            expect(service.sortedCalls()).toEqual(pageCustomKeyCalls(item));
        });

        it('answers the call after a failed fetch on the same builder', async () => {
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
            const adapter = createAdapter('users', flaky);
            const query = buildCustomKeyResolverQuery({ fields: ['email', 'temperature', 'contact'] });

            await expect(adapter.findMany(query)).rejects.toThrow('remote down');

            expect(projectCustomKeyRecords(serialize(await adapter.findMany(query)), 'users')).toEqual(customKeyResolverData.users.map((user) => ({
                email: user.email,
                temperature: temperatureOf(user.id),
                contact: contactOf(user.email),
            })));
        });
    });

    describeMatrix(async (shape, kind, resolver) => {
        const queryBuilder = createQueryBuilder(shape.root);

        // the caller's own select, which the query leaves to it.
        if (shape.id === 'base') {
            queryBuilder.select(MATRIX_BASE_COLUMNS.map((column) => `${shape.root}.${column}`));
        }

        const adapter = new TypeormAdapter({
            queryBuilder,
            keyResolvers: {
                user: [resolver || keyTableResolver({
                    ...matrixSettings,
                    target: ParityUserSetting,
                    foreignKey: 'user_id',
                })],
            },
            ...createCustomKeyResolverSchema(shape.root),
        });
        const input = shape.input(kind);
        const records = JSON.parse(JSON.stringify(await adapter.findMany(buildCustomKeyResolverQuery(input)))) as ObjectLiteral[];

        // a narrowed include keeps its primary key in typeorm (the
        // documented include projection).
        return dropIncludeKeys(projectCustomKeyRecords(records, shape.root), input);
    }, [
        {
            shape: 'whole-relation',
            reason: 'a bare relation pick (`user`) without an include selects the join column and never hydrates ' +
                'the relation, without any key resolver as well (#1075)',
        },
    ]);

    describe('projection matrix: an embedded primary key', () => {
        // a badge's primary key `identity.id` lives inside an embedded.
        const badges = [{ identity: { id: 'b1' }, label: 'one' }, { identity: { id: 'b2' }, label: 'two' }];
        const kinds = () => ({
            'read-less': new SeamKeys({ names: ['revision'] }, {}, () => ({ revision: REVISION })),
            computed: new SeamKeys(
                { names: ['shout'] },
                { requires: ['label'] },
                (entity) => ({ shout: String(entity.label).toUpperCase() }),
            ),
            // a column of the embedded is a column typeorm selects and strips.
            'computed-embedded': new SeamKeys(
                { names: ['shout'] },
                { requires: ['identity.id'] },
                (entity) => ({ shout: String(entity.identity.id).toUpperCase() }),
            ),
            remote: new SeamKeys(
                { names: ['code'] },
                {
                    reference: 'identity.id',
                    fetch: async (references) => references.map((reference) => ({ reference, code: `#${String(reference)}` })),
                },
                (entity, { rows, referenceOf }) => rows.find((row) => row.reference === referenceOf(entity)),
            ),
            // the objects of the combinations are keyed `identity.id` and `label`.
            'remote-two': new SeamKeys(
                { names: ['code'] },
                {
                    reference: ['identity.id', 'label'],
                    fetch: async (references) => references.map((reference) => ({ reference, code: JSON.stringify(reference) })),
                },
                (entity, { rows, referenceOf }) => rows.find((row) => row.reference === referenceOf(entity)),
            ),
        });
        const rows = [
            ['read-less', ['revision']],
            // the embedded stays when the fieldset picks it.
            ['read-less', ['identity.id', 'revision']],
            ['computed', ['shout']],
            ['computed-embedded', ['shout']],
            ['remote', ['code']],
            ['remote-two', ['code']],
        ] as const;

        it.each(rows.map(([kind, fields]) => [`embedded x ${kind} (${fields.join(', ')})`, kind, [...fields]] as const))('%s', async (_name, kind, fields) => {
            // ordered by a column no fieldset picks: engines order unsorted rows differently.
            const query = defineQuery({ fields: [...fields], sorts: ['label'] });
            const adapter = new TypeormAdapter({
                queryBuilder: dataSource.getRepository(Badge).createQueryBuilder('badge'),
                keyResolvers: { badge: [kinds()[kind]] },
                schema: 'badge',
            });
            const records = JSON.parse(JSON.stringify(await adapter.findMany(query))) as ObjectLiteral[];
            const copies = badges.map((badge) => ({ ...badge, identity: { ...badge.identity } }));
            const oracle = await applyQueryAsync(query, copies, { keyResolvers: { badge: [kinds()[kind]] }, schema: 'badge' });

            expect(records).toEqual(oracle.data);
        });
    });

    it('loads the keys a fieldset names on a relation hydrated by its key, never its closed set', async () => {
        const service = createWeatherService();
        const named = await execute('items', defineQuery({
            fields: ['id', 'user.temperature', 'user.contact'],
            relations: ['user'],
        }), createKeyResolvers(service), { hydrationMode: 'key' });

        expect(named.slice(0, 2)).toEqual([
            {
                id: 1,
                user: {
                    id: 1,
                    temperature: 27,
                    contact: 'mailto:1@example.com',
                },
            },
            {
                id: 2,
                user: {
                    id: 1,
                    temperature: 27,
                    contact: 'mailto:1@example.com',
                },
            },
        ]);

        const closed = await execute('items', defineQuery({ relations: ['user'] }), createKeyResolvers(service), { hydrationMode: 'key' });

        expect(closed[0]).toEqual({
            id: 1,
            title: 'book',
            user_id: 1,
            user: { id: 1 },
        });
        expect(service.calls).toHaveLength(1);
    });

    it('selects the root primary key when the fieldset narrows the root to a key and picks only relation columns', async () => {
        const expected = customKeyResolverData.users.map((user) => ({
            revision: REVISION,
            realm: user.realm_id === null ? null : { name: `realm-${user.realm_id}` },
        }));
        const query = defineQuery({ fields: ['revision', 'realm.name'] });
        // the read selects no column to order by, and engines return the
        // rows in different orders (mysql): compare them by realm name.
        const unordered = (records: ObjectLiteral[]) => (JSON.parse(JSON.stringify(records)) as ObjectLiteral[])
            .sort((a, b) => String(a.realm?.name ?? '').localeCompare(String(b.realm?.name ?? '')));

        expect(unordered(await execute('users', query, createKeyResolvers(createWeatherService()))))
            .toEqual(unordered(expected));

        const adapter = new TypeormAdapter({
            queryBuilder: createQueryBuilder('users'),
            keyResolvers: createKeyResolvers(createWeatherService()),
            ...createCustomKeyResolverSchema('users'),
        });

        expect(unordered(await adapter.findMany(query))).toEqual(unordered(expected));
    });

    it('hydrates the same entities again, leaving no appended key', async () => {
        const service = createWeatherService();
        const queryBuilder = createQueryBuilder('items');
        const adapter = new TypeormAdapter({
            queryBuilder,
            keyResolvers: createKeyResolvers(service),
            ...createCustomKeyResolverSchema('items'),
        });
        const { hydrate } = adapter.execute(defineQuery({ fields: ['id', 'user.temperature', 'user.contact'] }));
        const entities = await queryBuilder.getMany() as ObjectLiteral[];

        await hydrate(entities);
        await hydrate(entities);

        expect(JSON.parse(JSON.stringify(entities[0]))).toEqual({
            id: 1,
            user: { temperature: temperatureOf(1), contact: 'mailto:1@example.com' },
        });
        expect(service.calls).toHaveLength(2);
    });

    it('drops the appended keys from the entities when a fetch fails', async () => {
        const failing : WeatherService = {
            ...createWeatherService(),
            read: async () => {
                throw new Error('remote down');
            },
        };
        const queryBuilder = createQueryBuilder('users');
        const adapter = new TypeormAdapter({
            queryBuilder,
            keyResolvers: createKeyResolvers(failing),
            ...createCustomKeyResolverSchema('users'),
        });
        const { hydrate } = adapter.execute(defineQuery({ fields: ['email', 'temperature', 'contact'] }));
        const entities = await queryBuilder.getMany() as ObjectLiteral[];

        await expect(hydrate(entities)).rejects.toThrow('remote down');

        expect(JSON.parse(JSON.stringify(entities[0]))).toEqual({ email: '1@example.com' });
    });

    // a column of a relation, and a name with an escaped dot, which no
    // column of the records spells.
    it.each<[string, string, TypeormKeyLoad]>([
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
    ])('refuses a load reading no plain column of its records when it is planned (%s, %s)', (feature, _key, load) => {
        const resolver : TypeormKeyResolver = {
            has: (key) => key.name === 'label',
            planLoads: () => [load],
            mount: () => undefined,
        };
        const adapter = new TypeormAdapter({
            queryBuilder: createQueryBuilder('users'),
            keyResolvers: { user: [resolver] },
            schema: 'user',
        });

        expect(() => adapter.execute(defineQuery({ fields: ['id', 'label'] })))
            .toThrow(expect.objectContaining({ feature, issues: [] }));
    });

    it('refuses a resolver claiming a column or a relation of an entity when the key is read', () => {
        // `email` is a column, `realm` a relation of every user.
        const shadow = () => ({ user: [new ComputedKeys({ names: ['email', 'realm'] })] });
        const overlap = expect.objectContaining({ feature: 'key-resolver:overlap' });

        // constructing the adapter reads no key.
        const users = new TypeormAdapter({
            queryBuilder: createQueryBuilder('users'),
            keyResolvers: shadow(),
            ...createCustomKeyResolverSchema('users'),
        });

        expect(() => users.execute(defineQuery({ fields: ['id', 'email'] }))).toThrow(overlap);
        expect(() => users.execute(defineQuery({ filters: eq('realm', null) }))).toThrow(overlap);

        const items = new TypeormAdapter({
            queryBuilder: createQueryBuilder('items'),
            keyResolvers: shadow(),
            ...createCustomKeyResolverSchema('items'),
        });

        expect(() => items.execute(defineQuery({ fields: ['id', 'user.email'] }))).toThrow(overlap);
        // a key the entity does not store stays the resolver's.
        expect(() => new TypeormAdapter({
            queryBuilder: createQueryBuilder('items'),
            keyResolvers: createKeyResolvers(createWeatherService()),
            ...createCustomKeyResolverSchema('items'),
        }).execute(defineQuery({ fields: ['id', 'user.contact'] }))).not.toThrow();
    });

    it('binds every read to the schema of its query and its own resolvers', async () => {
        const service = createWeatherService();
        const temperature = createRemoteKeys(temperatureKeys, service);
        const adapter = new TypeormAdapter({
            queryBuilder: createQueryBuilder('items'),
            keyResolvers: { user: [temperature] },
            ...createCustomKeyResolverSchema('items'),
        });
        const query = defineQuery({ fields: ['id', 'user.temperature', 'user.contact'], sorts: ['id'] });
        const own = { keyResolvers: { user: [new ComputedKeys(contactKeys)] } };

        // the resolvers of a read serve that read only.
        expect(JSON.parse(JSON.stringify((await adapter.findMany(query, own))[0]))).toEqual({
            id: 1,
            user: { temperature: temperatureOf(1), contact: 'mailto:1@example.com' },
        });
        // the next read knows no `contact`: a column of no user.
        await expect(adapter.findMany(query)).rejects.toThrow(/contact/);

        // a read with resolvers but no schema information is refused as a
        // whole, whatever it names: a server configuration fault.
        expect(() => new TypeormAdapter({ queryBuilder: createQueryBuilder('items'), keyResolvers: { user: [temperature] } })
            .execute(defineQuery({ fields: ['id'] })))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:schema', issues: [] }));
        // an empty map registers no resolver.
        expect(() => new TypeormAdapter({ queryBuilder: createQueryBuilder('items'), keyResolvers: {} }).execute(defineQuery({ fields: ['id'] })))
            .not.toThrow();
    });

    it('continues a parsed read with its schema, never the adapter\'s, and refuses one across roots', async () => {
        const { registry } = createCustomKeyResolverSchema('items');
        const parser = new SimpleParser(registry);
        const queryBuilder = createQueryBuilder('users');
        const adapter = new TypeormAdapter({
            queryBuilder,
            schema: 'item',
            registry,
        });
        const keyResolvers = { user: [new ComputedKeys(contactKeys)] };
        // the user 1 of a read, as plain data.
        const readUser = async (hydrate: (entities: ObjectLiteral[]) => Promise<void>) => {
            const entities = await queryBuilder.getMany();

            await hydrate(entities);

            return JSON.parse(JSON.stringify(entities.find((entity) => entity.id === 1)));
        };

        adapter.execute(parser.parse({ fields: ['id', 'contact'] }, { schema: 'user' }), { keyResolvers });

        expect(await readUser(adapter.execute(defineQuery({ fields: ['email'] }), { clear: false }).hydrate))
            .toEqual({
                id: 1,
                email: '1@example.com',
                contact: contactOf('1@example.com'),
            });

        // a read without resolvers is continued alike.
        adapter.execute(parser.parse({ fields: ['id'] }, { schema: 'user' }));

        expect(await readUser(adapter.execute(defineQuery({ fields: ['contact'] }), { clear: false, keyResolvers }).hydrate))
            .toEqual({ id: 1, contact: contactOf('1@example.com') });

        // a server fault, not the request's: no issue trace.
        expect(() => adapter.execute(parser.parse({ fields: ['id'] }, { schema: 'item' }), { clear: false }))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:continuation', issues: [] }));
    });
});
