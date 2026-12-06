/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    AdapterError,
    ICondition,
    IQuery,
    ObjectLiteral,
} from '@rapiq/core';
import {
    ErrorCode,
    ITSELF,
    SchemaRegistry,
    defineQuery,
    defineSchema,
    elemMatch,
    eq,
    hasFieldConditions,
    isBaseError,
    not,
    or,
    regex,
    startsWith,
} from '@rapiq/core';
import { applyFieldConditions } from '@rapiq/adapter-memory';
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
import { serveKeys } from '../data/key-resolvers';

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
    // a key differing only in case: LIKE compares it case-insensitively
    // on sqlite and mysql.
    zeta: {
        internal: {},
        custom: { 'APP.secret': 's', 'app.mode': 'x' },
    },
    // a case variant of an excluded key: `not in` drops it under a
    // case-insensitive collation (mysql).
    eta: {
        internal: {},
        custom: { SALARY: '200', department: 'ops' },
    },
};

function buildRegistry(nameSuffixCondition?: ICondition) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'user',
        fields: {
            allowed: ['id', 'first_name', 'clientId', 'attributes.*'],
            default: ['id', 'first_name'],
            ...(nameSuffixCondition ? { validate: (name: string) => (name === 'attributes.*' ? nameSuffixCondition : true) } : {}),
        },
        filters: { allowed: ['first_name', 'clientId', 'attributes.*'] },
        sorts: { allowed: ['first_name'] },
        pagination: { maxLimit: 10 },
    }));

    return registry;
}

describe('src/adapter/key-value (wildcard keys)', () => {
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
                last_name: 'wildcard',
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
        .where('user.last_name = :lastName', { lastName: 'wildcard' })
        .orderBy('user.first_name', 'ASC');

    const parse = (input: ObjectLiteral, nameSuffixCondition?: ICondition) => new SimpleParser(buildRegistry(nameSuffixCondition))
        .parse(input, { schema: 'user' });

    const load = async (query: IQuery) : Promise<Record<string, ObjectLiteral>> => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({
            queryBuilder,
            ...serveKeys(queryBuilder, [internal, custom].map((item) => keyTableResolver(item))),
        });
        const output = adapter.execute(query);

        logger.queries = [];

        const entities = await queryBuilder.getMany();

        await output.hydrate(entities);

        return Object.fromEntries((entities as ObjectLiteral[]).map((entity) => [entity.first_name, entity]));
    };

    it('should load the named keys of a wildcard, dots included, and nothing else', async () => {
        const entities = await load(parse({ fields: ['first_name', 'attributes.department', 'attributes.app.theme'] }));

        expect(entities.alpha).toEqual({
            first_name: 'alpha',
            attributes: { department: 'sales', 'app.theme': 'dark' },
        });
        expect(entities.none).toEqual({ first_name: 'none', attributes: {} });

        const side = logger.queries.filter((entry) => /user_attribute/i.test(entry.query));

        expect(side).toHaveLength(1);
        expect(side[0]!.parameters).toEqual(expect.arrayContaining(['department', 'app.theme']));
    });

    it('should filter on a dotted wildcard key', async () => {
        const entities = await load(parse({ filters: { 'attributes.app.theme': 'dark' } }));

        expect(Object.keys(entities)).toEqual(['alpha']);
    });

    it('should read every key of a whole-prefix read minus the excluded', async () => {
        const entities = await load(parse({ fields: ['first_name', 'attributes', '-attributes.salary'] }));

        expect(entities.alpha!.attributes).toEqual({
            department: 'sales',
            location: 'berlin',
            'app.theme': 'dark',
        });
        expect(entities.beta!.attributes).toEqual({ department: 'sales', location: 'paris' });
    });

    it('should keep a case variant of an excluded key', async () => {
        const entities = await load(parse({ fields: ['first_name', 'attributes', '-attributes.salary'] }));

        expect(entities.eta!.attributes).toEqual({ SALARY: '200', department: 'ops' });
    });

    it('should never narrow the load of a whole-prefix read by its name suffix condition or an exclusion', async () => {
        const condition = or(startsWith(ITSELF, 'app.'), not(eq(ITSELF, 'salary')));
        const entities = await load(parse({ fields: ['first_name', 'attributes', '-attributes.location'] }, condition));

        expect(entities.alpha!.attributes).toEqual({
            department: 'sales',
            salary: '100',
            'app.theme': 'dark',
        });

        const side = logger.queries.filter((entry) => /user_attribute/i.test(entry.query));

        expect(side).toHaveLength(1);
        expect(side[0]!.parameters).not.toContain('app.%');
        expect(side[0]!.parameters).not.toContain('salary');
        expect(side[0]!.parameters).not.toContain('location');
    });

    it('should keep a case variant a negated name suffix condition keeps, after the fetch', async () => {
        const query = parse({ fields: ['first_name', 'attributes'] }, not(startsWith(ITSELF, 'app.')));
        const entities = await load(query);

        const output = applyFieldConditions(query.fields, Object.values(entities));

        expect(output.find((entity) => entity.first_name === 'zeta')!.attributes).toEqual({ 'APP.secret': 's' });
    });

    it('should hide the keys the name suffix condition fails after the fetch, case-sensitively', async () => {
        const query = parse({ fields: ['first_name', 'attributes'] }, startsWith(ITSELF, 'app.'));
        const entities = await load(query);

        expect(hasFieldConditions(query)).toBe(true);

        const output = applyFieldConditions(query.fields, Object.values(entities));

        expect(output.find((entity) => entity.first_name === 'zeta')!.attributes).toEqual({ 'app.mode': 'x' });
        expect(output.find((entity) => entity.first_name === 'alpha')!.attributes).toEqual({ 'app.theme': 'dark' });
    });

    it('should hide the keys a name suffix condition the dialect cannot render fails, after the fetch', async () => {
        const query = parse({ fields: ['first_name', 'attributes'] }, regex(ITSELF, '^app'));
        const entities = await load(query);

        const output = applyFieldConditions(query.fields, Object.values(entities));

        expect(output.find((entity) => entity.first_name === 'alpha')!.attributes).toEqual({ 'app.theme': 'dark' });
    });

    it('should refuse a prefix named like a relation of its records holding other rows when it is read', () => {
        // `realm.name` would read as a key below the prefix, never as
        // the relation's column. A prefix named like the relation to its
        // own rows (`attributes`) reads those rows as a map.
        const queryBuilder = build();
        const adapter = new TypeormAdapter({
            queryBuilder,
            ...serveKeys(queryBuilder, [keyTableResolver({ ...custom, prefix: 'realm' })]),
        });

        expect(() => adapter.execute(defineQuery<ObjectLiteral>({ fields: ['id', 'realm.name'] })))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:overlap' }));
    });

    it('should never load a prefix for the default projection', async () => {
        const entities = await load(parse({}));

        expect(entities.alpha).toEqual({ id: entities.alpha!.id, first_name: 'alpha' });
        expect(entities.alpha!.attributes).toBeUndefined();
    });

    it('should filter on and read keys with a dash or a colon', async () => {
        const attributes = dataSource.getRepository(UserAttribute);
        const beta = await dataSource.getRepository(User).findOneByOrFail({ first_name: 'beta', last_name: 'wildcard' });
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

            expect(Object.keys(filtered)).toEqual(['beta']);

            const entities = await load(parse({ fields: ['first_name', 'attributes.oidc:sub', 'attributes.app-theme'] }));

            expect(entities.beta!.attributes).toEqual({ 'oidc:sub': 's1', 'app-theme': 'light' });
            expect(entities.alpha!.attributes).toEqual({});
        } finally {
            await attributes.remove(rows);
        }
    });

    it('should serve a flat and a prefix resolver over one table together', async () => {
        const entities = await load(parse({ fields: ['first_name', 'clientId', 'attributes'] }));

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
        expect({ ...entities.none }).toEqual({
            first_name: 'none',
            clientId: null,
            attributes: {},
        });
    });

    it('should refuse an include or a sort of a served key with an issue trace, on an open schema', () => {
        // no relations or sorts allow-list: the parser passes the keys on,
        // and the adapter refuses them as a client error (400), not a 500.
        const registry = new SchemaRegistry();

        registry.add(defineSchema<ObjectLiteral>({
            name: 'user',
            fields: { allowed: ['id', 'first_name', 'clientId'] },
        }));

        const cases : [ObjectLiteral, string, string[]][] = [
            [{ relations: ['clientId'] }, 'relations:key-resolver', ['clientId']],
            [{ sorts: ['-clientId'] }, 'sorts:key-resolver', ['clientId']],
            // a prefix the schema declares no wildcard for
            [{ relations: ['attributes'] }, 'relations:key-resolver', ['attributes']],
        ];

        for (const [input, feature, path] of cases) {
            const query = new SimpleParser(registry).parse(input, { schema: 'user' });

            let error : unknown;

            try {
                new TypeormAdapter({
                    queryBuilder: build(),
                    schema: 'user',
                    registry,
                    keyResolvers: { user: [internal, custom].map((item) => keyTableResolver(item)) },
                }).execute(query);
            } catch (e) {
                error = e;
            }

            expect(isBaseError(error)).toBe(true);
            expect(error).toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED, feature });
            expect((error as AdapterError).issues).toEqual([
                expect.objectContaining({ code: ErrorCode.FEATURE_UNSUPPORTED, path }),
            ]);
        }
    });

    it('should refuse an array operator on a served prefix typed, not as a driver error', async () => {
        // a hand-built query: the parsers refuse it. The prefix is never
        // joined, so no condition may reference an alias of it.
        let error : unknown;

        try {
            const queryBuilder = build();
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [keyTableResolver(custom)]) });

            adapter.execute(defineQuery<ObjectLiteral>({ filters: elemMatch('attributes', eq('name', 'department')) }));

            await queryBuilder.getMany();
        } catch (e) {
            error = e;
        }

        expect(isBaseError(error)).toBe(true);
        expect((error as { code?: string }).code).toEqual(ErrorCode.OPERATOR_UNSUPPORTED);
    });
});
