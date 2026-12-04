/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IQuery,
    KeyValidator,
    KeyValidatorMany,
    ObjectLiteral,
} from '@rapiq/core';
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
    elemMatch,
    eq,
    gt,
    isBaseError,
} from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type {
    DataSource,
    DataSourceOptions,
    Logger,
    QueryRunner,
} from 'typeorm';
import type { TypeormKeyTableResolverOptions } from '../../src';
import { TypeormAdapter, keyTableResolver } from '../../src';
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

const internal : TypeormKeyTableResolverOptions<UserAttribute> = {
    target: UserAttribute,
    foreignKey: 'userId',
    condition: eq('kind', 'internal'),
    keys: ['clientId'],
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

const custom : TypeormKeyTableResolverOptions<UserAttribute> = {
    target: UserAttribute,
    foreignKey: 'userId',
    condition: eq('kind', 'custom'),
    prefix: 'attributes',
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

type FieldsHooks = {
    validate?: KeyValidator,
    validateMany?: KeyValidatorMany,
};

function buildRegistry(
    input?: KeyValidatorMany | FieldsHooks,
    relationsDefault?: string[],
) : SchemaRegistry {
    const registry = new SchemaRegistry();
    const hooks : FieldsHooks = typeof input === 'function' ? { validateMany: input } : (input || {});

    registry.add(defineSchema<ObjectLiteral>({
        name: 'user',
        fields: {
            allowed: ['id', 'first_name', 'clientId'],
            default: ['id', 'first_name'],
            ...hooks,
        },
        filters: { allowed: ['first_name', 'clientId'] },
        sorts: { allowed: ['first_name'] },
        pagination: { maxLimit: 10 },
        relations: {
            allowed: ['attributes'],
            keyValue: ['attributes'],
            ...(relationsDefault ? { default: relationsDefault } : {}),
        },
    }));

    return registry;
}

/**
 * The batches of a fields hook that carry keys of the key-value relation: the
 * parse also judges the implicit root projection (#1017), which names none.
 */
function keyValueBatches(mock: { mock: { calls: unknown[][] } }) : string[][] {
    return mock.mock.calls
        .map(([names]) => (Array.isArray(names) ? names : [names]) as string[])
        .filter((names) => names.some((name) => name.startsWith('attributes.')));
}

describe('src/adapter/module.ts (key-value relation, rapiq#917)', () => {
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

    const parseAsync = (input: ObjectLiteral, registry = buildRegistry()) => new SimpleParser(registry)
        .parseAsync(input, { schema: 'user' });

    const load = async (
        query: IQuery,
        options: {
            tables?: TypeormKeyTableResolverOptions[],
        } = {},
    ) => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, keyResolvers: (options.tables || [custom]).map((item) => keyTableResolver(item)) });
        const output = adapter.execute(query);

        logger.queries = [];

        const entities = await queryBuilder.getMany();

        await output.hydrate(entities);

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
        const adapter = new TypeormAdapter({ queryBuilder, keyResolvers: [custom].map((item) => keyTableResolver(item)) });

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
                keyResolvers: [custom].map((item) => keyTableResolver(item)),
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

    it('should combine a key-value filter with a filter across a to-many relation', async () => {
        // the key-value relation under another name, so the entity relation
        // `attributes` stays a real to-many join (rendered as EXISTS).
        const extras : TypeormKeyTableResolverOptions<UserAttribute> = { ...custom, prefix: 'extras' };

        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, keyResolvers: [extras].map((item) => keyTableResolver(item)) });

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

    it('should gate a whole-map read through the schema validateMany', async () => {
        const validateMany = vi.fn((names: string[]) => Object.fromEntries(names
            .map((name) => [name, name !== 'attributes.salary'])));

        const entities = byName(await load(parse({ relations: ['attributes'] }, buildRegistry(validateMany))));

        // the parse judged the implicit root projection only.
        expect(validateMany.mock.calls[0]![0]).toEqual(['id', 'first_name']);

        // one call per hydrate: the loaded names of every parent at once.
        expect(keyValueBatches(validateMany)).toHaveLength(1);
        expect([...keyValueBatches(validateMany)[0]!].sort()).toEqual([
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
        expect(entities.beta!.attributes).toEqual({ department: 'sales', location: 'paris' });
        expect(entities.none!.attributes).toEqual({});
    });

    it('should gate a key-value relations default the client did not name', async () => {
        const validateMany = vi.fn((names: string[]) => Object.fromEntries(names
            .map((name) => [name, name !== 'attributes.salary'])));

        const entities = byName(await load(parse({}, buildRegistry(validateMany, ['attributes']))));

        // gated once, at load time: the parse judged the root columns only.
        expect(validateMany.mock.calls[0]![0]).toEqual(['id', 'first_name']);
        expect(keyValueBatches(validateMany)).toHaveLength(1);
        expect([...keyValueBatches(validateMany)[0]!].sort()).toEqual([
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
        expect(entities.beta!.attributes).toEqual({ department: 'sales', location: 'paris' });
    });

    it('should gate an exclusion-only fieldset through the schema validateMany', async () => {
        const validateMany = vi.fn((names: string[]) => Object.fromEntries(names
            .map((name) => [name, name !== 'attributes.salary'])));

        const entities = byName(await load(parse(
            { fields: { attributes: '-location' } },
            buildRegistry(validateMany),
        )));

        expect(keyValueBatches(validateMany)).toHaveLength(1);
        expect([...keyValueBatches(validateMany)[0]!].sort()).toEqual([
            'attributes.app.theme',
            'attributes.department',
            'attributes.salary',
        ]);
        expect(entities.alpha!.attributes).toEqual({ department: 'sales', 'app.theme': 'dark' });
    });

    it('should gate named keys at parse time only', async () => {
        const validateMany = vi.fn((names: string[]) => Object.fromEntries(names
            .map((name) => [name, name !== 'attributes.salary'])));

        const entities = byName(await load(parse(
            { fields: { attributes: 'department,salary' } },
            buildRegistry(validateMany),
        )));

        expect(validateMany).toHaveBeenCalledTimes(1);
        expect(entities.alpha!.attributes).toEqual({ department: 'sales' });
    });

    it('should await an async schema hook', async () => {
        const registry = buildRegistry(async (names) => Object.fromEntries(names
            .map((name) => [name, !name.startsWith('attributes.') || name === 'attributes.location'])));

        const entities = byName(await load(await parseAsync({ relations: ['attributes'] }, registry)));

        expect(entities.alpha!.attributes).toEqual({ location: 'berlin' });
        expect(entities.none!.attributes).toEqual({});
    });

    it('should gate through a per-key schema validate', async () => {
        const validate = vi.fn((name: string) => !name.startsWith('attributes.') ||
            name === 'attributes.department' ||
            name === 'attributes.app.theme');

        const entities = byName(await load(parse({ relations: ['attributes'] }, buildRegistry({ validate }))));

        expect(keyValueBatches(validate)).toHaveLength(4);
        expect(entities.alpha!.attributes).toEqual({ department: 'sales', 'app.theme': 'dark' });
        expect(entities.gamma!.attributes).toEqual({ department: 'hr' });
    });

    it('should drop a key whose verdict is a condition or missing', async () => {
        const registry = buildRegistry((names) => Object.fromEntries(names.map((name) => {
            if (name === 'attributes.salary') {
                return [name, false];
            }

            // a condition verdict cannot apply to a loaded key.
            if (name === 'attributes.location') {
                return [name, eq('first_name', 'alpha')];
            }

            // a missing verdict rejects the key.
            if (name === 'attributes.app.theme') {
                return [];
            }

            return [name, true];
        }).filter((entry) => entry.length > 0)));

        const entities = byName(await load(parse({ relations: ['attributes'] }, registry)));

        expect(entities.alpha!.attributes).toEqual({ department: 'sales' });
        expect(entities.beta!.attributes).toEqual({ department: 'sales' });
    });

    it('should mount the whole map without a schema hook', async () => {
        const query = parse({ relations: ['attributes'] });

        expect(query.relations.value[0]!.keyValueGate).toBeUndefined();

        const entities = byName(await load(query));

        expect(Object.keys(entities.alpha!.attributes).sort()).toEqual([
            'app.theme',
            'department',
            'location',
            'salary',
        ]);
    });

    it('should propagate a throwing schema hook', async () => {
        const registry = buildRegistry(() => {
            throw new Error('denied');
        });

        // the parse already runs the hook on the implicit root projection
        // (#1017), so the server error surfaces there, unconverted.
        expect(() => parse({ relations: ['attributes'] }, registry)).toThrow('denied');

        // a hook throwing on the loaded keys only propagates from the load.
        const gated = buildRegistry((names) => {
            const loaded = names.some((name) => name.startsWith('attributes.'));

            if (loaded) {
                throw new Error('denied');
            }

            return Object.fromEntries(names.map((name) => [name, true]));
        });

        await expect(load(parse({ relations: ['attributes'] }, gated))).rejects.toThrow('denied');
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

    it('should filter on and narrow to keys with a dash or a colon', async () => {
        const attributes = dataSource.getRepository(UserAttribute);
        const beta = await dataSource.getRepository(User).findOneByOrFail({ first_name: 'beta' });
        const rows = await attributes.save([
            { name: 'oidc:sub', value: 's1' },
            { name: 'app-theme', value: 'light' },
        ].map((row) => attributes.create({
            ...row,
            kind: 'custom',
            valueType: 'string',
            userId: beta.id,
        })));

        try {
            const filtered = await load(parse({ filters: { 'attributes.oidc:sub': 's1' } }));

            expect(filtered.map((entity) => entity.first_name)).toEqual(['beta']);

            const entities = byName(await load(parse({ fields: { attributes: 'oidc:sub,app-theme' } })));

            expect(entities.beta!.attributes).toEqual({ 'oidc:sub': 's1', 'app-theme': 'light' });
            expect(entities.alpha!.attributes).toEqual({});
        } finally {
            await attributes.remove(rows);
        }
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
        const adapter = new TypeormAdapter({ queryBuilder, keyResolvers: [custom].map((item) => keyTableResolver(item)) });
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

    it('should refuse a sort on a key-value key', () => {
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

        const adapter = new TypeormAdapter({ queryBuilder: build(), keyResolvers: [custom].map((item) => keyTableResolver(item)) });
        const query = new Query({ sorts: new Sorts([new Sort('attributes.department', SortDirection.ASC)]) });

        try {
            adapter.execute(query);
            expect.unreachable();
        } catch (e) {
            expect(isBaseError(e)).toBe(true);
        }
    });

    it('should refuse an array operator on the served relation typed, not as a driver error', async () => {
        // a hand-built query: the parsers refuse it. The relation is
        // never joined, so no condition may reference its alias.
        for (const relations of [[], ['attributes']]) {
            let error : unknown;

            try {
                const queryBuilder = build();
                const adapter = new TypeormAdapter({ queryBuilder, keyResolvers: [custom].map((item) => keyTableResolver(item)) });

                adapter.execute(defineQuery<ObjectLiteral>({
                    relations,
                    filters: elemMatch('attributes', eq('name', 'department')),
                }));

                await queryBuilder.getMany();
            } catch (e) {
                error = e;
            }

            expect(isBaseError(error)).toBe(true);
            expect((error as { code?: string }).code).toEqual(ErrorCode.OPERATOR_UNSUPPORTED);
        }
    });

    it('should refuse a range on a key-value key', () => {
        const adapter = new TypeormAdapter({ queryBuilder: build(), keyResolvers: [custom].map((item) => keyTableResolver(item)) });

        try {
            adapter.execute(defineQuery<ObjectLiteral>({ filters: gt('attributes.department', 'a') }));
            expect.unreachable();
        } catch (e) {
            expect(isBaseError(e)).toBe(true);
        }
    });
});
