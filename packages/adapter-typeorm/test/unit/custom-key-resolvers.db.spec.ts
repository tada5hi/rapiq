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
    ObjectLiteral,
    ScopedKey,
} from '@rapiq/core';
import { defineQuery, eq } from '@rapiq/core';
import { applyQueryAsync } from '@rapiq/adapter-memory';
import type { SqlKeyFragment } from '@rapiq/adapter-sql';
import type { DataSource, DataSourceOptions, SelectQueryBuilder } from 'typeorm';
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
import type { MatrixKind, MatrixShape } from '../../../adapter-memory/test/data/key-resolver-matrix';
import {
    MATRIX_BASE_COLUMNS,
    MatrixKeys,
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

type NamedLoad = TypeormKeyLoad & { names: string[] };

/**
 * Whether the relation path `scope` of the builder's root reaches a
 * `ParityUser`: the resolvers serve every user a query reaches.
 */
function reachesUser(queryBuilder: SelectQueryBuilder<any>, scope: string) : boolean {
    const { mainAlias } = queryBuilder.expressionMap;

    if (!mainAlias || !mainAlias.hasMetadata) {
        return false;
    }

    let { metadata } = mainAlias;

    for (const segment of scope.length > 0 ? scope.split('.') : []) {
        const relation = metadata.findRelationWithPropertyPath(segment);

        if (!relation) {
            return false;
        }

        metadata = relation.inverseEntityMetadata;
    }

    return metadata.target === ParityUser;
}

/**
 * B: keys computed from the entity's own columns, which a load requires
 * and never reads; a filter compares the column the key derives from.
 */
class ComputedKeys implements TypeormKeyResolver {
    constructor(readonly serving: CustomKeyServing) {}

    has(key: ScopedKey, context: TypeormKeyContext) : boolean {
        return !!readCustomKeyName(this.serving, key.name) && reachesUser(context.queryBuilder, key.scope);
    }

    filter(key: ScopedKey, plan: ConditionPlan, context: TypeormKeyContext) : SqlKeyFragment {
        const leaf = planContactLeaf(key, plan);

        if (typeof leaf.email === 'undefined') {
            return [leaf.negated ? '1 = 1' : '1 = 0', []];
        }

        const { filters } = context;
        const field = filters.buildField(key.scope.length > 0 ? `${key.scope}.email` : 'email');
        const placeholder = filters.buildParamPlaceholder();
        const sql = leaf.caseFold ?
            `${filters.caseFold(field)} = ${filters.caseFold(placeholder)}` :
            `${field} = ${placeholder}`;

        // the null-inclusive complement: a user a left join misses is kept.
        return [leaf.negated ? `case when ${sql} then 1 else 0 end = 0` : sql, [leaf.email]];
    }

    planLoads(request: KeyLoadRequest, context: TypeormKeyContext) : NamedLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => reachesUser(context.queryBuilder, scope))
            .map((read) => ({
                scope: read.scope,
                names: read.names,
                requires: requireContactColumns(read.names),
            }));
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

    has(key: ScopedKey, context: TypeormKeyContext) : boolean {
        return !!readCustomKeyName(this.serving, key.name) && reachesUser(context.queryBuilder, key.scope);
    }

    planLoads(request: KeyLoadRequest, context: TypeormKeyContext) : NamedLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => reachesUser(context.queryBuilder, scope))
            .map((read) => ({ scope: read.scope, names: read.names }));
    }

    mount(entities: ObjectLiteral[], { load }: TypeormKeyLoaded<NamedLoad>) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names, { revision: REVISION });
        }
    }
}

function createKeyResolvers(root: CustomKeyResolverCase['root'], service: WeatherService) : TypeormKeyResolver[] {
    return [
        new RemoteKeys(temperatureKeys, customKeyResolverPaths[root], service),
        new RemoteKeys(weatherKeys, customKeyResolverPaths[root], service),
        new ComputedKeys(contactKeys),
        new ComputedKeys(displayKeys),
        new ConstantKeys(revisionKeys),
    ];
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
        keyResolvers: TypeormKeyResolver[],
        options: { hydrationMode?: 'full' | 'key' } = {},
    ) => {
        const queryBuilder = createQueryBuilder(root);
        const adapter = new TypeormAdapter({
            queryBuilder,
            keyResolvers,
            ...(options.hydrationMode ? { relations: { hydrationMode: options.hydrationMode } } : {}),
        });
        const { hydrate } = adapter.execute(query);
        const entities = await queryBuilder.getMany() as ObjectLiteral[];

        await hydrate(entities);

        return JSON.parse(JSON.stringify(entities)) as ObjectLiteral[];
    };

    it.each(customKeyResolverCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
        const service = createWeatherService();
        const run = () => execute(item.root, buildCustomKeyResolverQuery(item.input), createKeyResolvers(item.root, service));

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
            keyResolvers: createKeyResolvers(root, service),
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


    describe('projection matrix', () => {
        const cells = buildMatrixCells([
            {
                shape: 'whole-relation',
                reason: 'typeorm hydrates a relation through an include only: a bare relation pick (`user`) selects ' +
                    'its join column, without any key resolver as well',
            },
        ]);

        const run = async (shape: MatrixShape, kind: MatrixKind) => {
            const created = createMatrixResolver(kind.id, customKeyResolverPaths[shape.root]);
            const queryBuilder = createQueryBuilder(shape.root);

            // the caller's own select, which the query leaves to it.
            if (shape.id === 'base') {
                queryBuilder.select(MATRIX_BASE_COLUMNS.map((column) => `${shape.root}.${column}`));
            }

            const adapter = new TypeormAdapter({
                queryBuilder,
                keyResolvers: [created ? created.resolver : keyTableResolver({
                    ...matrixSettings, 
                    target: ParityUserSetting, 
                    foreignKey: 'user_id', 
                })],
            });
            const input = shape.input(kind);
            const records = JSON.parse(JSON.stringify(await adapter.findMany(buildCustomKeyResolverQuery(input)))) as ObjectLiteral[];

            // a narrowed include keeps its primary key in typeorm (the
            // documented include projection).
            return { records: dropIncludeKeys(projectCustomKeyRecords(records, shape.root), input), calls: created ? created.calls : [] };
        };

        it.each(cells.filter((cell) => !cell.skip).map((cell) => [cell.name, cell] as const))('%s', async (_name, { shape, kind }) => {
            const oracle = await runMatrixOracle(shape, kind);

            expect(await run(shape, kind)).toEqual(oracle);
        });

        it.skip.each(cells.filter((cell) => cell.skip).map((cell) => [cell.name, cell.skip] as const))('%s (skipped: %s)', () => undefined);

        describe('an embedded primary key', () => {
            // a badge's primary key `identity.id` lives inside an embedded.
            const badges = [{ identity: { id: 'b1' }, label: 'one' }, { identity: { id: 'b2' }, label: 'two' }];
            const kinds = () => ({
                'read-less': new MatrixKeys({ names: ['revision'] }, [''], {}, () => ({ revision: REVISION })),
                computed: new MatrixKeys(
                    { names: ['shout'] },
                    [''],
                    { requires: ['label'] },
                    (entity) => ({ shout: String(entity.label).toUpperCase() }),
                ),
                // a column of the embedded is a column typeorm selects and strips.
                'computed-embedded': new MatrixKeys(
                    { names: ['shout'] },
                    [''],
                    { requires: ['identity.id'] },
                    (entity) => ({ shout: String(entity.identity.id).toUpperCase() }),
                ),
                remote: new MatrixKeys(
                    { names: ['code'] },
                    [''],
                    {
                        reference: 'identity.id',
                        fetch: async (references) => references.map((reference) => ({ reference, code: `#${String(reference)}` })),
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
            ] as const;

            it.each(rows.map(([kind, fields]) => [`embedded x ${kind} (${fields.join(', ')})`, kind, [...fields]] as const))('%s', async (_name, kind, fields) => {
                // ordered by a column no fieldset picks: engines order unsorted rows differently.
                const query = defineQuery({ fields: [...fields], sorts: ['label'] });
                const adapter = new TypeormAdapter({
                    queryBuilder: dataSource.getRepository(Badge).createQueryBuilder('badge'),
                    keyResolvers: [kinds()[kind]],
                });
                const records = JSON.parse(JSON.stringify(await adapter.findMany(query))) as ObjectLiteral[];
                const copies = badges.map((badge) => ({ ...badge, identity: { ...badge.identity } }));
                const oracle = await applyQueryAsync(query, copies, { keyResolvers: [kinds()[kind]] });

                expect(records).toEqual(oracle.data);
            });
        });
    });

    it('loads the keys a fieldset names on a relation hydrated by its key, never its closed set', async () => {
        const service = createWeatherService();
        const named = await execute('items', defineQuery({
            fields: ['id', 'user.temperature', 'user.contact'],
            relations: ['user'],
        }), createKeyResolvers('items', service), { hydrationMode: 'key' });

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

        const closed = await execute('items', defineQuery({ relations: ['user'] }), createKeyResolvers('items', service), { hydrationMode: 'key' });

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

        expect(unordered(await execute('users', query, createKeyResolvers('users', createWeatherService()))))
            .toEqual(unordered(expected));

        const adapter = new TypeormAdapter({
            queryBuilder: createQueryBuilder('users'),
            keyResolvers: createKeyResolvers('users', createWeatherService()),
        });

        expect(unordered(await adapter.findMany(query))).toEqual(unordered(expected));
    });

    it('hydrates the same entities again, leaving no appended key', async () => {
        const service = createWeatherService();
        const queryBuilder = createQueryBuilder('items');
        const adapter = new TypeormAdapter({ queryBuilder, keyResolvers: createKeyResolvers('items', service) });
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
        const adapter = new TypeormAdapter({ queryBuilder, keyResolvers: createKeyResolvers('users', failing) });
        const { hydrate } = adapter.execute(defineQuery({ fields: ['email', 'temperature', 'contact'] }));
        const entities = await queryBuilder.getMany() as ObjectLiteral[];

        await expect(hydrate(entities)).rejects.toThrow('remote down');

        expect(JSON.parse(JSON.stringify(entities[0]))).toEqual({ email: '1@example.com' });
    });

    it.each<[string, TypeormKeyLoad]>([
        ['key-load:reference', {
            scope: '',
            reference: 'realm.id',
            fetch: async () => [],
        }],
        ['key-load:requires', { scope: '', requires: ['realm.name'] }],
    ])('refuses a load reading a column of a relation when it is planned (%s)', (feature, load) => {
        const resolver : TypeormKeyResolver = {
            has: (key) => key.scope === '' && key.name === 'label',
            planLoads: () => [load],
            mount: () => undefined,
        };
        const adapter = new TypeormAdapter({ queryBuilder: createQueryBuilder('users'), keyResolvers: [resolver] });

        expect(() => adapter.execute(defineQuery({ fields: ['id', 'label'] })))
            .toThrow(expect.objectContaining({ feature, issues: [] }));
    });

    it('refuses a resolver claiming a column or a relation of an entity when the key is read', () => {
        // `email` is a column, `realm` a relation of every user.
        const shadow = () => [new ComputedKeys({ names: ['email', 'realm'] })];
        const overlap = expect.objectContaining({ feature: 'key-resolver:overlap' });

        // constructing the adapter reads no key.
        const users = new TypeormAdapter({ queryBuilder: createQueryBuilder('users'), keyResolvers: shadow() });

        expect(() => users.execute(defineQuery({ fields: ['id', 'email'] }))).toThrow(overlap);
        expect(() => users.execute(defineQuery({ filters: eq('realm', null) }))).toThrow(overlap);

        const items = new TypeormAdapter({ queryBuilder: createQueryBuilder('items'), keyResolvers: shadow() });

        expect(() => items.execute(defineQuery({ fields: ['id', 'user.email'] }))).toThrow(overlap);
        // a key the entity does not store stays the resolver's.
        expect(() => new TypeormAdapter({ queryBuilder: createQueryBuilder('items'), keyResolvers: createKeyResolvers('items', createWeatherService()) })
            .execute(defineQuery({ fields: ['id', 'user.contact'] }))).not.toThrow();
    });
});
