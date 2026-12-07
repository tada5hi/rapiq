/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    SchemaRegistry,
    and,
    defineQuery,
    defineSchema,
    eq,
    gt,
    inArray,
    isBaseError,
    ne,
    not,
} from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { DataSource, SelectQueryBuilder } from 'typeorm';
import type { TypeormKeyTableResolverOptions } from '../../src';
import { TypeormAdapter, defineSchemaRegistryWithDataSource, keyTableResolver } from '../../src';
import { Realm } from '../data/entity/realm';
import { User } from '../data/entity/user';
import { UserAttribute } from '../data/entity/user-attribute';
import { createDataSource } from '../data/factory';
import { serveKeys } from '../data/key-resolvers';

const table : TypeormKeyTableResolverOptions<UserAttribute> = {
    target: UserAttribute,
    foreignKey: 'userId',
    condition: eq('kind', 'internal'),
    keys: ['clientId', 'tokenUrl'],
    decode: (row) => row.value,
    // a parser coerces a numeric-looking value: compare its text.
    encode: (operand) => (operand === null || typeof operand === 'object' ?
        undefined :
        { value: String(operand), condition: eq('valueType', 'string') }),
};

type AttributeSeed = {
    kind: string, 
    name: string, 
    value: string 
};

/**
 * `both` carries both internal rows, `client` only `clientId`,
 * `other` a different `clientId` plus a custom row named `clientId`
 * with the value `abc` (it must never match: `condition` excludes it), and
 * `none` no internal row at all, only the same custom decoy.
 */
const SEED : Record<string, AttributeSeed[]> = {
    both: [
        {
            kind: 'internal', 
            name: 'clientId', 
            value: 'abc', 
        },
        {
            kind: 'internal', 
            name: 'tokenUrl', 
            value: 'https://x', 
        },
    ],
    client: [
        {
            kind: 'internal', 
            name: 'clientId', 
            value: 'abc', 
        },
    ],
    other: [
        {
            kind: 'internal', 
            name: 'clientId', 
            value: 'xyz', 
        },
        {
            kind: 'custom', 
            name: 'clientId', 
            value: 'abc', 
        },
    ],
    none: [
        {
            kind: 'custom', 
            name: 'clientId', 
            value: 'abc', 
        },
    ],
};

function expectAdapterError(fn: () => unknown, code: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { code?: string }).code).toEqual(code);
}

describe('src/adapter/module.ts (key-value table filters, rapiq#917)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = createDataSource();
        await dataSource.initialize();
        await dataSource.synchronize();

        const users = dataSource.getRepository(User);
        const attributes = dataSource.getRepository(UserAttribute);

        for (const [name, rows] of Object.entries(SEED)) {
            const user = await users.save(users.create({
                first_name: name,
                last_name: 'kv',
                age: 30,
                email: `${name}@example.com`,
            }));

            await attributes.save(rows.map((row) => attributes.create({
                ...row,
                valueType: 'string',
                valueHash: `h:${row.value.toLowerCase()}`,
                userId: user.id,
            })));
        }
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const build = () => dataSource.getRepository(User)
        .createQueryBuilder('user')
        .where('user.last_name = :lastName', { lastName: 'kv' });

    const apply = (
        query: Parameters<TypeormAdapter['execute']>[0],
        options: Parameters<TypeormAdapter['execute']>[1] = {},
        queryBuilder: SelectQueryBuilder<User> = build(),
    ) => {
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [table].map((item) => keyTableResolver(item))) });

        adapter.execute(query, options);

        return queryBuilder;
    };

    const run = async (filters: ICondition, options: Parameters<TypeormAdapter['execute']>[1] = {}) => {
        const entities = await apply(defineQuery<ObjectLiteral>({ filters }), options)
            .orderBy('user.first_name', 'ASC')
            .getMany();

        return entities.map((entity) => entity.first_name);
    };

    it('should match the internal row only', async () => {
        expect(await run(eq('clientId', 'abc'))).toEqual(['both', 'client']);
    });

    it('should match two served keys on two different rows', async () => {
        expect(await run(and(eq('clientId', 'abc'), eq('tokenUrl', 'https://x')))).toEqual(['both']);
    });

    it('should include a parent without the row in ne', async () => {
        expect(await run(ne('clientId', 'abc'))).toEqual(['none', 'other']);
    });

    it('should match a parent without the row for null', async () => {
        expect(await run(eq('clientId', null))).toEqual(['none']);
        expect(await run(ne('clientId', null))).toEqual(['both', 'client', 'other']);
    });

    it('should read a row with a NULL value as null, as hydrate() mounts it', async () => {
        const users = dataSource.getRepository(User);
        const attributes = dataSource.getRepository(UserAttribute);
        const user = await users.save(users.create({
            first_name: 'nullvalue',
            last_name: 'kv',
            age: 30,
            email: 'nullvalue@example.com',
        }));

        await attributes.save(attributes.create({
            kind: 'internal',
            name: 'clientId',
            value: null,
            valueType: 'string',
            userId: user.id,
        }));

        try {
            expect(await run(eq('clientId', null))).toEqual(['none', 'nullvalue']);
            expect(await run(ne('clientId', null))).toEqual(['both', 'client', 'other']);
            expect(await run(inArray('clientId', ['abc', null]))).toEqual(['both', 'client', 'none', 'nullvalue']);
            expect(await run(not(eq('clientId', null)))).toEqual(['both', 'client', 'other']);

            // the filter agrees with the mounted value
            const queryBuilder = build().andWhere('user.id = :id', { id: user.id });
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [table].map((item) => keyTableResolver(item))) });
            const { hydrate } = adapter.execute(defineQuery<ObjectLiteral>({}));
            const entities = await queryBuilder.getMany();

            await hydrate(entities);

            expect((entities[0] as ObjectLiteral).clientId ?? null).toBeNull();
        } finally {
            await attributes.delete({ userId: user.id });
            await users.delete({ id: user.id });
        }
    });

    it('should match a null member of in as row absence', async () => {
        expect(await run(inArray('clientId', ['abc', null]))).toEqual(['both', 'client', 'none']);
    });

    it('should fold case unless the key is case-sensitive', async () => {
        expect(await run(eq('clientId', 'ABC'))).toEqual(['both', 'client']);

        const matches = await run(eq('clientId', 'ABC'), { caseSensitive: ['clientId'] });

        // mysql's default *_ci collation compares text case-insensitively
        // even without the fold.
        const caseSensitiveEngine = dataSource.options.type !== 'mysql';

        expect(matches).toEqual(caseSensitiveEngine ? [] : ['both', 'client']);
    });

    it('should widen the visible rows through an in() descriptor condition', async () => {
        const wide = { ...table, condition: inArray('kind', ['internal', 'custom']) };
        const queryBuilder = build();

        new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [wide].map((item) => keyTableResolver(item))) })
            .execute(defineQuery<ObjectLiteral>({ filters: eq('clientId', 'abc') }));

        const entities = await queryBuilder.orderBy('user.first_name', 'ASC').getMany();

        expect(entities.map((entity) => entity.first_name)).toEqual(['both', 'client', 'none', 'other']);
    });

    it('should apply an operand condition the encoder returns', async () => {
        const typed = {
            ...table,
            encode: (operand: unknown) => ({ value: String(operand), condition: eq('valueType', 'number') }),
        };
        const queryBuilder = build();

        new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [typed].map((item) => keyTableResolver(item))) })
            .execute(defineQuery<ObjectLiteral>({ filters: eq('clientId', 'abc') }));

        // every seeded row is typed `string`, so none satisfies the operand.
        expect(await queryBuilder.getMany()).toEqual([]);
    });

    it('should compare a filter column exactly, the value column staying the null check', async () => {
        const hashed = keyTableResolver({
            ...table,
            filterColumn: 'valueHash',
            encode: (operand) => ({
                value: `h:${String(operand).toLowerCase()}`, 
                fold: false, 
                condition: eq('valueType', 'string'), 
            }),
        });
        const queryBuilder = build();

        new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [hashed]) })
            .execute(defineQuery<ObjectLiteral>({ filters: eq('clientId', 'ABC') }));

        expect(queryBuilder.getQuery()).toContain('value_hash');
        expect(queryBuilder.getQuery()).not.toMatch(/lower\(/i);

        const entities = await queryBuilder.orderBy('user.first_name', 'ASC').getMany();

        expect(entities.map((entity) => entity.first_name)).toEqual(['both', 'client']);
    });

    it('should match a row holding any stored form of an operand', async () => {
        const twice = keyTableResolver({
            ...table,
            encode: (operand) => [
                { value: String(operand), condition: eq('valueType', 'string') },
                { value: String(operand).split('').reverse().join(''), condition: eq('valueType', 'string') },
            ],
        });
        const read = async (filters: ICondition) => {
            const queryBuilder = build();

            new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [twice]) })
                .execute(defineQuery<ObjectLiteral>({ filters }));

            const entities = await queryBuilder.orderBy('user.first_name', 'ASC').getMany();

            return entities.map((entity) => entity.first_name);
        };

        // `zyx` reads as `xyz` backwards: the internal row of `other`.
        expect(await read(eq('clientId', 'abc'))).toEqual(['both', 'client']);
        expect(await read(eq('clientId', 'zyx'))).toEqual(['other']);
        expect(await read(ne('clientId', 'zyx'))).toEqual(['both', 'client', 'none']);
    });

    it('should refuse a sort on a served key', () => {
        expectAdapterError(() => apply(defineQuery<ObjectLiteral>({ sorts: ['clientId'] })), ErrorCode.FEATURE_UNSUPPORTED);
    });

    it('should refuse an ordering operator on a served key', () => {
        expectAdapterError(
            () => apply(defineQuery<ObjectLiteral>({ filters: gt('clientId', 'a') })),
            ErrorCode.OPERATOR_UNSUPPORTED,
        );
    });

    it('should correlate with the exists subquery when a filter also crosses a to-many relation', async () => {
        const queryBuilder = apply(defineQuery<ObjectLiteral>({
            filters: and(eq('clientId', 'abc'), eq('attributes.name', 'tokenUrl')),
            relations: ['attributes'],
        }));

        expect(queryBuilder.getQuery()).toContain('user_exists_kv');

        const entities = await queryBuilder.orderBy('user.first_name', 'ASC').getMany();

        expect(entities.map((entity) => entity.first_name)).toEqual(['both']);
        expect(entities[0]!.attributes.map((attribute) => attribute.name).sort())
            .toEqual(['clientId', 'tokenUrl']);
    });

    it('should complement a served filter exactly under not()', async () => {
        const all = await run(and());
        const positive = await run(eq('clientId', 'abc'));
        const negated = await run(not(eq('clientId', 'abc')));

        expect(negated).toEqual(all.filter((name) => !positive.includes(name)));
        expect(negated).toEqual(['none', 'other']);
    });

    it('should refuse a table serving a column or relation of the root when the key is read', () => {
        for (const key of ['email', 'attributes']) {
            const queryBuilder = build();
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [keyTableResolver({ ...table, keys: [key] })]) });

            expect(() => adapter.execute(defineQuery<ObjectLiteral>({ filters: eq(key, 'abc') })))
                .toThrow(expect.objectContaining({ feature: 'key-resolver:overlap' }));
        }
    });

    describe('a grouped read', () => {
        const grouped = () => defineQuery<ObjectLiteral>({ groups: ['first_name'], filters: eq('clientId', 'abc') });
        const groupNames = async (queryBuilder: SelectQueryBuilder<User>) => (await queryBuilder.getRawMany())
            .map((row) => Object.values(row)[0])
            .sort();

        it('should read keys through the schema object the adapter is given', async () => {
            const registry = defineSchemaRegistryWithDataSource(dataSource);
            const queryBuilder = build();

            new TypeormAdapter({
                queryBuilder,
                schema: registry.get('user')!,
                registry,
                keyResolvers: { user: [keyTableResolver(table)] },
            }).executeGrouped(grouped());

            expect(await groupNames(queryBuilder)).toEqual(['both', 'client']);
        });

        it('should read keys through the resolvers of the read, never those of an earlier one', async () => {
            const queryBuilder = build();
            const adapter = new TypeormAdapter({ queryBuilder, schema: 'user' });
            const keyResolvers = { user: [keyTableResolver(table)] };

            adapter.executeGrouped(grouped(), { keyResolvers });

            expect(await groupNames(queryBuilder)).toEqual(['both', 'client']);

            // an earlier read's resolvers do not serve the next one: the
            // key is a column of no user then.
            const next = build();
            const reused = new TypeormAdapter({ queryBuilder: next, schema: 'user' });

            reused.execute(defineQuery<ObjectLiteral>({ fields: ['id'] }), { keyResolvers });
            reused.executeGrouped(grouped());

            await expect(next.getRawMany()).rejects.toThrow(/clientId/);
        });
    });

    it('should continue a read with clear: false, the keys it claimed staying claimed', async () => {
        const queryBuilder = build().orderBy('user.first_name', 'ASC');
        const adapter = new TypeormAdapter({ queryBuilder, schema: 'user' });

        adapter.execute(defineQuery<ObjectLiteral>({ fields: ['first_name', 'clientId'] }), { keyResolvers: { user: [keyTableResolver(table)] } });

        const { hydrate } = adapter.execute(defineQuery<ObjectLiteral>({ filters: eq('clientId', 'abc') }), { clear: false });
        const entities = await queryBuilder.getMany();

        await hydrate(entities);

        expect(entities.map((entity) => [entity.first_name, (entity as ObjectLiteral).clientId])).toEqual([['both', 'abc'], ['client', 'abc']]);
    });

    it('should refuse a table serving a column of the root when the entities are read whole, before any query', async () => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [keyTableResolver({ ...table, keys: ['email', 'theme'] })]) });

        // the load would overwrite every email with the rows of `email`.
        await expect(adapter.findMany(defineQuery<ObjectLiteral>({})))
            .rejects.toThrow(expect.objectContaining({ feature: 'key-resolver:overlap' }));
    });

    it('should refuse a table registered under the schema of another entity than its rows hang off', () => {
        const queryBuilder = dataSource.getRepository(Realm).createQueryBuilder('realm');
        // registered under `realm`, while its rows hang off users.
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [keyTableResolver(table)]) });

        expect(() => adapter.execute(defineQuery<ObjectLiteral>({ filters: eq('clientId', 'abc') })))
            .toThrow(expect.objectContaining({ feature: 'key-value:schema', issues: [] }));
        expect(() => adapter.execute(defineQuery<ObjectLiteral>({ fields: ['clientId'] })))
            .toThrow(expect.objectContaining({ feature: 'key-value:schema' }));
    });

    it('should refuse a descriptor property the target does not have', () => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({
            queryBuilder,
            ...serveKeys(queryBuilder, [keyTableResolver({ ...table, foreignKey: 'ownerId' })]),
        });

        expect(() => adapter.execute(defineQuery<ObjectLiteral>({ filters: eq('clientId', 'abc') })))
            .toThrow(AdapterError);
    });

    it('should count every match while paging', async () => {
        const [entities, total] = await apply(defineQuery<ObjectLiteral>({
            filters: eq('clientId', 'abc'),
            pagination: { limit: 1 },
        }))
            .orderBy('user.first_name', 'ASC')
            .getManyAndCount();

        expect(entities).toHaveLength(1);
        expect(total).toEqual(2);
    });

    it('should match a numeric-looking stored value the parser coerced to a number', async () => {
        const users = dataSource.getRepository(User);
        const attributes = dataSource.getRepository(UserAttribute);
        const user = await users.save(users.create({
            first_name: 'numeric',
            last_name: 'kv-numeric',
            age: 30,
            email: 'numeric@example.com',
        }));

        await attributes.save(attributes.create({
            kind: 'internal',
            name: 'clientId',
            value: '12345',
            valueType: 'string',
            userId: user.id,
        }));

        try {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<ObjectLiteral>({
                name: 'user',
                filters: { allowed: ['clientId'] },
            }));

            const query = new SimpleParser(registry).parse(
                { filters: { clientId: '12345' } },
                { schema: 'user' },
            );

            const queryBuilder = dataSource.getRepository(User)
                .createQueryBuilder('user')
                .where('user.last_name = :lastName', { lastName: 'kv-numeric' });

            new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [table].map((item) => keyTableResolver(item))) }).execute(query);

            const entities = await queryBuilder.getMany();

            expect(entities.map((entity) => entity.first_name)).toEqual(['numeric']);
        } finally {
            await attributes.delete({ userId: user.id });
            await users.delete({ id: user.id });
        }
    });
});
