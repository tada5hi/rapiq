/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery, ObjectLiteral } from '@rapiq/core';
import {
    ErrorCode,
    Query,
    SchemaRegistry,
    Sort,
    SortDirection,
    Sorts,
    and,
    defineQuery,
    defineSchema,
    eq,
    gt,
    isBaseError,
} from '@rapiq/core';
import { flat, nested } from '@rapiq/adapter-sql';
import { SimpleParser } from '@rapiq/parser-simple';
import type {
    DataSource,
    DataSourceOptions,
    Logger,
    QueryRunner,
} from 'typeorm';
import type { KeyValueTable, TypeormAdapterHydrateOptions } from '../../src';
import { TypeormAdapter } from '../../src';
import { User } from '../data/entity/user';
import { UserAttribute } from '../data/entity/user-attribute';
import { createDataSource, createDataSourceOptions } from '../data/factory';

type LoggedQuery = {
    query: string,
    parameters: unknown[],
};

class RecordingLogger implements Logger {
    queries : LoggedQuery[] = [];

    logQuery(query: string, parameters?: unknown[], _queryRunner?: QueryRunner) {
        this.queries.push({ query, parameters: parameters || [] });
    }

    logQueryError() {}

    logQuerySlow() {}

    logSchemaBuild() {}

    logMigration() {}

    log() {}
}

const internal : KeyValueTable<UserAttribute> = {
    target: UserAttribute,
    foreignKey: 'userId',
    condition: eq('kind', 'internal'),
    mount: flat(['clientId']),
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

const custom : KeyValueTable<UserAttribute> = {
    target: UserAttribute,
    foreignKey: 'userId',
    condition: eq('kind', 'custom'),
    mount: nested('attributes'),
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

/**
 * first name -> internal and custom rows. `none` has no row at all.
 */
const SEED : Record<string, { internal: Record<string, string>, custom: Record<string, string> }> = {
    alpha: {
        internal: { clientId: 'a1' },
        custom: {
            department: 'sales',
            location: 'berlin',
            salary: '100',
            'app.theme': 'dark',
        },
    },
    beta: {
        internal: {},
        custom: { department: 'sales', location: 'paris' },
    },
    gamma: {
        internal: { clientId: 'c1' },
        custom: { department: 'hr', location: 'berlin' },
    },
    none: { internal: {}, custom: {} },
};

function buildRegistry(validateMany?: (names: string[]) => Record<string, boolean>) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'user',
        fields: {
            allowed: ['id', 'first_name', 'clientId'],
            default: ['id', 'first_name'],
            ...(validateMany ? { validateMany } : {}),
        },
        filters: { allowed: ['first_name', 'clientId'] },
        sorts: { allowed: ['first_name'] },
        pagination: { maxLimit: 10 },
        relations: {
            allowed: ['attributes'],
            keyed: ['attributes'],
        },
    }));

    return registry;
}

describe('src/adapter/module.ts (keyed relation, rapiq#917)', () => {
    let dataSource : DataSource;
    let logger : RecordingLogger;

    beforeAll(async () => {
        logger = new RecordingLogger();
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            logger,
        } as DataSourceOptions);
        await dataSource.initialize();
        await dataSource.synchronize();

        const users = dataSource.getRepository(User);
        const attributes = dataSource.getRepository(UserAttribute);

        for (const [name, seed] of Object.entries(SEED)) {
            const user = await users.save(users.create({
                first_name: name,
                last_name: 'keyed',
                age: 30,
                email: `${name}@example.com`,
            }));

            const rows = [
                ...Object.entries(seed.internal).map(([key, value]) => ({
                    kind: 'internal',
                    name: key,
                    value,
                })),
                ...Object.entries(seed.custom).map(([key, value]) => ({
                    kind: 'custom',
                    name: key,
                    value,
                })),
            ];

            await attributes.save(rows.map((row) => attributes.create({
                ...row,
                valueType: 'string',
                userId: user.id,
            })));
        }
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const build = () => dataSource.getRepository(User)
        .createQueryBuilder('user')
        .where('user.last_name = :lastName', { lastName: 'keyed' })
        .orderBy('user.first_name', 'ASC');

    const sideQueries = () => logger.queries.filter((entry) => /user_attribute/i.test(entry.query));

    const parse = (input: ObjectLiteral, registry = buildRegistry()) => new SimpleParser(registry)
        .parse(input, { schema: 'user' });

    const load = async (
        query: IQuery,
        options: {
            tables?: KeyValueTable[],
            validate?: TypeormAdapterHydrateOptions['validate'],
        } = {},
    ) => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, keyValueTables: options.tables || [custom] });
        const output = adapter.execute(query);

        logger.queries = [];

        const entities = await queryBuilder.getMany();

        await output.hydrate(entities, options.validate ? { validate: options.validate } : undefined);

        return entities as ObjectLiteral[];
    };

    const byName = (entities: ObjectLiteral[]) => Object.fromEntries(
        entities.map((entity) => [entity.first_name, entity]),
    );

    it('should mount the whole map on include, dotted keys included', async () => {
        const entities = byName(await load(parse({ relations: ['attributes'] })));

        expect(entities.alpha!.attributes).toEqual({
            department: 'sales',
            location: 'berlin',
            salary: '100',
            'app.theme': 'dark',
        });
        expect(entities.beta!.attributes).toEqual({ department: 'sales', location: 'paris' });
        expect(entities.none!.attributes).toEqual({});

        // never joined: only the side query reads the table.
        expect(sideQueries()).toHaveLength(1);
    });

    it('should not join the served relation on the bound builder', () => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, keyValueTables: [custom] });

        adapter.execute(parse({ relations: ['attributes'] }));

        expect(queryBuilder.expressionMap.joinAttributes).toHaveLength(0);
        expect(queryBuilder.getQuery()).not.toMatch(/user_attribute/i);
    });

    it('should not join the served relation under joinAndSelect or key hydration', () => {
        for (const hydrationMode of ['full', 'key'] as const) {
            const queryBuilder = build();
            const onJoin = vi.fn();
            const adapter = new TypeormAdapter({
                queryBuilder,
                keyValueTables: [custom],
                relations: {
                    joinAndSelect: true,
                    hydrationMode,
                    onJoin,
                },
            });

            for (const input of [{ fields: { attributes: 'department' } }, { relations: ['attributes'] }]) {
                adapter.execute(parse(input));

                expect(onJoin).not.toHaveBeenCalled();
                expect(queryBuilder.expressionMap.joinAttributes).toHaveLength(0);
            }
        }
    });

    it('should combine a keyed filter with a filter across a to-many relation', async () => {
        // the keyed relation under another name, so the entity relation
        // `attributes` stays a real to-many join (rendered as EXISTS).
        const extras : KeyValueTable<UserAttribute> = { ...custom, mount: nested('extras') };

        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, keyValueTables: [extras] });

        adapter.execute(defineQuery<ObjectLiteral>({
            filters: and(
                eq('extras.department', 'sales'),
                eq('attributes.value', 'paris'),
            ),
        }));

        const entities = await queryBuilder.getMany();

        expect(entities.map((entity) => entity.first_name)).toEqual(['beta']);
        expect(queryBuilder.getQuery()).toMatch(/EXISTS/i);
    });

    it('should narrow the map to the requested keys and bind only them', async () => {
        const entities = byName(await load(parse({ fields: { attributes: 'department,app.theme' } })));

        expect(entities.alpha!.attributes).toEqual({ department: 'sales', 'app.theme': 'dark' });
        expect(entities.gamma!.attributes).toEqual({ department: 'hr' });
        expect(entities.none!.attributes).toEqual({});

        const side = sideQueries();

        expect(side).toHaveLength(1);
        expect(side[0]!.parameters).toContain('department');
        expect(side[0]!.parameters).toContain('app.theme');
        expect(side[0]!.parameters).not.toContain('location');
    });

    it('should bind only the key the fields gate let through', async () => {
        const registry = buildRegistry((names) => Object.fromEntries(names
            .map((name) => [name, name !== 'attributes.salary'])));

        const entities = byName(await load(parse({ fields: { attributes: 'department,salary' } }, registry)));

        expect(entities.alpha!.attributes).toEqual({ department: 'sales' });

        const side = sideQueries();

        expect(side).toHaveLength(1);
        expect(side[0]!.parameters).toContain('department');
        expect(side[0]!.parameters).not.toContain('salary');
    });

    it('should drop the names the hydrate gate rejects on a whole-map read', async () => {
        const validate = vi.fn(async (names: string[]) => names.filter((name) => name !== 'attributes.salary'));

        const entities = byName(await load(parse({ relations: ['attributes'] }), { validate }));

        expect(validate).toHaveBeenCalledTimes(1);
        expect([...validate.mock.calls[0]![0]].sort()).toEqual([
            'attributes.app.theme',
            'attributes.department',
            'attributes.location',
            'attributes.salary',
        ]);

        expect(entities.alpha!.attributes).toEqual({
            department: 'sales',
            location: 'berlin',
            'app.theme': 'dark',
        });
        expect(entities.none!.attributes).toEqual({});
    });

    it('should keep only the keys a verdict record answers exactly true', async () => {
        const validate = vi.fn((names: string[]) => Object.fromEntries(names.map((name) => {
            if (name === 'attributes.salary') {
                return [name, false];
            }

            // a condition verdict cannot apply to loaded rows.
            if (name === 'attributes.location') {
                return [name, eq('first_name', 'alpha')];
            }

            // a missing verdict rejects the key.
            if (name === 'attributes.app.theme') {
                return [];
            }

            return [name, true];
        }).filter((entry) => entry.length > 0)));

        const entities = byName(await load(parse({ relations: ['attributes'] }), { validate }));

        expect(validate).toHaveBeenCalledTimes(1);
        expect(entities.alpha!.attributes).toEqual({ department: 'sales' });
        expect(entities.beta!.attributes).toEqual({ department: 'sales' });
    });

    it('should accept an async verdict record', async () => {
        const entities = byName(await load(parse({ relations: ['attributes'] }), { validate: async (names) => Object.fromEntries(names.map((name) => [name, name === 'attributes.location'])) }));

        expect(entities.alpha!.attributes).toEqual({ location: 'berlin' });
        expect(entities.none!.attributes).toEqual({});
    });

    it('should propagate a throwing gate', async () => {
        await expect(load(parse({ relations: ['attributes'] }), {
            validate: () => {
                throw new Error('denied');
            },
        })).rejects.toThrow('denied');
    });

    it('should not run the hydrate gate for a narrowed read', async () => {
        const validate = vi.fn((names: string[]) => names);

        await load(parse({ fields: { attributes: 'department' } }), { validate });

        expect(validate).not.toHaveBeenCalled();
    });

    it('should match a parent through two keys on two different rows', async () => {
        const entities = await load(parse({
            filters: {
                'attributes.department': 'sales',
                'attributes.location': 'berlin',
            },
        }));

        expect(entities.map((entity) => entity.first_name)).toEqual(['alpha']);
    });

    it('should match a dotted key', async () => {
        const entities = await load(parse({ filters: { 'attributes.app.theme': 'dark' } }));

        expect(entities.map((entity) => entity.first_name)).toEqual(['alpha']);
    });

    it('should include a parent without the row in ne and null', async () => {
        const ne = await load(parse({ filters: { 'attributes.department': '!sales' } }));
        const isNull = await load(parse({ filters: { 'attributes.department': 'null' } }));
        const notNull = await load(parse({ filters: { 'attributes.department': '!null' } }));

        expect(ne.map((entity) => entity.first_name)).toEqual(['gamma', 'none']);
        expect(isNull.map((entity) => entity.first_name)).toEqual(['none']);
        expect(notNull.map((entity) => entity.first_name)).toEqual(['alpha', 'beta', 'gamma']);
    });

    it('should page and count correctly with the relation included', async () => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, keyValueTables: [custom] });
        const output = adapter.execute(parse({ relations: ['attributes'], pagination: { limit: 2, offset: 1 } }));

        const [entities, total] = await queryBuilder.getManyAndCount();

        await output.hydrate(entities);

        expect(total).toEqual(4);
        expect(entities.map((entity) => entity.first_name)).toEqual(['beta', 'gamma']);
        expect(entities.map((entity) => (entity as ObjectLiteral).attributes)).toEqual([
            { department: 'sales', location: 'paris' },
            { department: 'hr', location: 'berlin' },
        ]);
    });

    it('should serve a flat and a nested table over one entity together', async () => {
        const query = parse({ fields: ['first_name', 'clientId'], relations: ['attributes'] });
        const entities = byName(await load(query, { tables: [internal, custom] }));

        expect({ ...entities.alpha }).toEqual({
            first_name: 'alpha',
            clientId: 'a1',
            attributes: {
                department: 'sales',
                location: 'berlin',
                salary: '100',
                'app.theme': 'dark',
            },
        });
        expect({ ...entities.beta }).toEqual({
            first_name: 'beta',
            clientId: null,
            attributes: { department: 'sales', location: 'paris' },
        });
        expect({ ...entities.none }).toEqual({
            first_name: 'none',
            clientId: null,
            attributes: {},
        });
    });

    it('should strip the parent key it added for a sparse root select', async () => {
        const entities = await load(parse({ fields: ['first_name'], relations: ['attributes'] }));

        for (const entity of entities) {
            expect(Object.keys(entity).filter((key) => typeof entity[key] !== 'undefined').sort())
                .toEqual(['attributes', 'first_name']);
        }
    });

    it('should refuse a sort on a keyed key', () => {
        // the parser drops it, or refuses it with keyNotAllowed under a
        // throwing policy; the adapter is the backstop.
        expect(parse({ sorts: 'attributes.department' }).sorts.value).toEqual([]);

        try {
            new SimpleParser(buildRegistry()).parse(
                { sorts: 'attributes.department' },
                { schema: 'user', throwOnFailure: true },
            );
            expect.unreachable();
        } catch (e) {
            expect(isBaseError(e)).toBe(true);
            expect(JSON.stringify(e)).toContain(ErrorCode.KEY_NOT_ALLOWED);
        }

        const adapter = new TypeormAdapter({ queryBuilder: build(), keyValueTables: [custom] });
        const query = new Query({ sorts: new Sorts([new Sort('attributes.department', SortDirection.ASC)]) });

        try {
            adapter.execute(query);
            expect.unreachable();
        } catch (e) {
            expect(isBaseError(e)).toBe(true);
        }
    });

    it('should refuse a range on a keyed key', () => {
        const adapter = new TypeormAdapter({ queryBuilder: build(), keyValueTables: [custom] });

        try {
            adapter.execute(defineQuery<ObjectLiteral>({ filters: gt('attributes.department', 'a') }));
            expect.unreachable();
        } catch (e) {
            expect(isBaseError(e)).toBe(true);
        }
    });
});
