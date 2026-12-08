/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    ErrorCode,
    Field,
    Fields,
    Query,
    Relation,
    Relations,
    SchemaRegistry,
    Sort,
    Sorts,
    defineQuery,
    defineSchema,
    eq,
} from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { DataSource } from 'typeorm';
import { TypeormAdapter, keyTableResolver } from '../../src';
import { Realm } from '../data/entity/realm';
import { User } from '../data/entity/user';
import { UserAttribute } from '../data/entity/user-attribute';
import { createDataSource } from '../data/factory';
import { createRealmSeed } from '../data/seeder/realm';
import { createUserSeed } from '../data/seeder/user';

/**
 * The runners: execute, fetch, hydrate and the post-fetch field
 * condition pass in one call (rapiq#1067).
 */
describe('src/adapter/module.ts (findMany, findManyAndCount)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = createDataSource();
        await dataSource.initialize();
        await dataSource.synchronize();

        const [caleb] = await createUserSeed(dataSource);
        const [master] = await createRealmSeed(dataSource);

        await dataSource.getRepository(User).update(caleb.id, {
            realm_id: master.id,
            profile: { firstName: 'Caleb', lastName: 'Barrows' },
        });

        const attributes = dataSource.getRepository(UserAttribute);

        await attributes.save(attributes.create({
            kind: 'internal',
            name: 'clientId',
            value: 'c1',
            valueType: 'string',
            userId: caleb.id,
        }));
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const createAdapter = () => new TypeormAdapter({
        queryBuilder: dataSource.getRepository(User).createQueryBuilder('user'),
        keyResolvers: {
            user: [keyTableResolver<UserAttribute>({
                target: UserAttribute,
                foreignKey: 'userId',
                condition: eq('kind', 'internal'),
                keys: ['clientId'],
                decode: (row) => row.value,
            })],
        },
        schema: 'user',
    });

    // `email` is visible on the rows where `age` is 60 only (Aston, not Caleb)
    const buildConditionQuery = () => new Query({
        fields: new Fields([new Field('email', undefined, eq('age', 60))]),
        sorts: new Sorts([new Sort('age')]),
    });

    it('should return the entities the query selects', async () => {
        const users = await createAdapter().findMany<User>(defineQuery<User>({
            fields: ['id', 'first_name'],
            sorts: { age: 'ASC' },
            pagination: { limit: 1 },
        }));

        expect(users.map((user) => user.first_name)).toEqual(['Caleb']);
    });

    it('should count the matches before pagination', async () => {
        const [users, total] = await createAdapter().findManyAndCount(defineQuery<User>({
            fields: ['id'],
            pagination: { limit: 1 },
        }));

        expect(users).toHaveLength(1);
        expect(total).toBe(2);
    });

    it('should mount the keys of the key resolvers', async () => {
        const users = await createAdapter().findMany(defineQuery({
            fields: ['first_name', 'clientId'],
            sorts: { age: 'ASC' },
        }));

        expect(users.map((user) => user.clientId)).toEqual(['c1', null]);
    });

    it('should apply the field conditions', async () => {
        const users = await createAdapter().findMany(buildConditionQuery());

        expect(users[0]).not.toHaveProperty('email');
        expect(users[1]!.email).toBe('ashton.nel@gmail.com');
    });

    it('should apply the field conditions to the counted page', async () => {
        const [users] = await createAdapter().findManyAndCount(buildConditionQuery());

        expect(users[0]).not.toHaveProperty('email');
    });

    // the keys an entity carries a value for
    const keysOf = (record: object) => Object.entries(record)
        .filter(([, value]) => typeof value !== 'undefined')
        .map(([key]) => key)
        .sort();

    it('should remove a column selected only as a condition operand', async () => {
        const users = await createAdapter().findMany(buildConditionQuery());

        expect(keysOf(users[0]!)).toEqual([]);
        expect(keysOf(users[1]!)).toEqual(['email']);
    });

    it('should keep a requested column a condition reads', async () => {
        const users = await createAdapter().findMany(new Query({
            fields: new Fields([new Field('age'), new Field('email', undefined, eq('age', 60))]),
            sorts: new Sorts([new Sort('age')]),
        }));

        expect(users.map((user) => user.age)).toEqual([18, 60]);
    });

    it('should remove a relation joined only for a condition operand', async () => {
        const users = await createAdapter().findMany(new Query({
            fields: new Fields([new Field('id'), new Field('email', undefined, eq('realm.name', 'master'))]),
            sorts: new Sorts([new Sort('age')]),
        }));

        expect(users[0]!.email).toBe('caleb.barrows@gmail.com');
        expect(users.map(keysOf)).toEqual([['email', 'id'], ['id']]);
    });

    it('should remove an operand column of an included relation', async () => {
        const users = await createAdapter().findMany(new Query({
            fields: new Fields([
                new Field('id'),
                new Field('realm.id'),
                new Field('email', undefined, eq('realm.name', 'master')),
            ]),
            relations: new Relations([new Relation('realm')]),
            sorts: new Sorts([new Sort('age')]),
        }));

        expect(keysOf(users[0]!.realm)).toEqual(['id']);
    });

    it('should remove an embedded selected only for a condition operand', async () => {
        const users = await createAdapter().findMany(new Query({
            fields: new Fields([new Field('id'), new Field('email', undefined, eq('profile.firstName', 'Caleb'))]),
            sorts: new Sorts([new Sort('age')]),
        }));

        expect(users.map(keysOf)).toEqual([['email', 'id'], ['id']]);
    });

    it('should keep an embedded the fieldset selects from', async () => {
        const users = await createAdapter().findMany(new Query({
            fields: new Fields([
                new Field('profile.lastName'),
                new Field('email', undefined, eq('profile.firstName', 'Caleb')),
            ]),
            sorts: new Sorts([new Sort('age')]),
        }));

        expect(keysOf(users[0]!.profile)).toEqual(['lastName']);
    });

    // #1105: a required column the fields policy keeps from the client
    const internal = (name: string) => new Field(name, undefined, undefined, undefined, true);

    it('should fetch an internal field and remove it from the result', async () => {
        const query = new Query({
            fields: new Fields([new Field('id'), internal('age')]),
            sorts: new Sorts([new Sort('age')]),
        });

        const users = await createAdapter().findMany<User>(query);

        expect(users.map(keysOf)).toEqual([['id'], ['id']]);

        // a fetch of the caller's own reads it
        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        const output = new TypeormAdapter({ queryBuilder }).execute(query);
        const entities = await queryBuilder.getMany();

        expect(entities.map((user) => user.age)).toEqual([18, 60]);

        await output.complete(entities);

        expect(entities.map(keysOf)).toEqual([['id'], ['id']]);
    });

    it('should finish a fetch of your own with complete() as findMany does', async () => {
        const query = new Query({
            fields: new Fields([
                new Field('first_name'),
                new Field('clientId'),
                new Field('email', undefined, eq('age', 60)),
                internal('realm_id'),
            ]),
            sorts: new Sorts([new Sort('age')]),
        });

        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        const adapter = new TypeormAdapter({
            queryBuilder,
            keyResolvers: {
                user: [keyTableResolver<UserAttribute>({
                    target: UserAttribute,
                    foreignKey: 'userId',
                    condition: eq('kind', 'internal'),
                    keys: ['clientId'],
                    decode: (row) => row.value,
                })],
            },
            schema: 'user',
        });
        const output = adapter.execute(query);
        const entities = await queryBuilder.getMany();


        // a check of the caller's own sees the internal and operand columns
        expect(entities.map((user) => [user.realm_id, user.age])).toEqual([[expect.anything(), 18], [null, 60]]);

        // a manual hydrate first: complete() does not load the keys again
        await output.hydrate(entities);

        const loaded = entities.map((user) => (user as ObjectLiteral).clientId);

        (entities[0] as ObjectLiteral).clientId = 'kept';

        await output.complete(entities);

        const users = entities;

        expect(users[0]).toBeInstanceOf(User);
        expect(loaded).toEqual(['c1', null]);
        expect(users.map((user) => (user as ObjectLiteral).clientId)).toEqual(['kept', null]);
        expect(users.map(keysOf)).toEqual([['clientId', 'first_name'], ['clientId', 'email', 'first_name']]);
        expect((await createAdapter().findMany(query)).map(keysOf)).toEqual(users.map(keysOf));
    });

    it('should complete a single entity, an empty read and a counted page', async () => {
        const query = new Query({
            fields: new Fields([
                new Field('first_name'),
                new Field('email', undefined, eq('age', 60)),
                internal('realm_id'),
            ]),
            sorts: new Sorts([new Sort('age')]),
        });

        // getOne(), finished as a one-element array
        let queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        let output = new TypeormAdapter({ queryBuilder }).execute(query);
        const one = await queryBuilder.getOne();

        await output.complete([one!]);

        expect(one).toBeInstanceOf(User);
        expect(keysOf(one!)).toEqual(['first_name']);

        // an empty read
        queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        output = new TypeormAdapter({ queryBuilder }).execute(query);
        queryBuilder.andWhere('user.id < 0');

        const none = await queryBuilder.getMany();

        await expect(output.complete(none)).resolves.toBeUndefined();
        expect(none).toEqual([]);

        // getManyAndCount()
        queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        output = new TypeormAdapter({ queryBuilder }).execute(query);

        const [page, total] = await queryBuilder.getManyAndCount();

        await output.complete(page);

        expect(total).toBe(2);
        expect(page.map(keysOf)).toEqual([['first_name'], ['email', 'first_name']]);
    });

    it('should let an internal field drive a field condition', async () => {
        const [users] = await createAdapter().findManyAndCount<User>(new Query({
            fields: new Fields([new Field('id'), new Field('email', undefined, eq('age', 60)), internal('age')]),
            sorts: new Sorts([new Sort('age')]),
        }));

        expect(users.map(keysOf)).toEqual([['id'], ['email', 'id']]);
    });

    describe('required columns of a parse (#1105)', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema<ObjectLiteral>({
            name: 'user',
            fields: {
                allowed: ['id', 'first_name', 'age'],
                required: ['age', 'realm_id'],
            },
            relations: { allowed: ['realm'] },
        }));
        registry.add(defineSchema<ObjectLiteral>({
            name: 'realm',
            fields: {
                allowed: ['id'],
                required: ['name'],
            },
        }));

        const parse = (input: Record<string, any>) => new SimpleParser(registry).parse({ ...input, sort: 'age' }, { schema: 'user' });

        it('should return the required columns the policy admits and fetch the others as internal fields', async () => {
            const query = parse({ fields: ['first_name', 'realm.id'], relations: ['realm'] });
            const users = await createAdapter().findMany<User>(query);

            // `realm_id` and `realm.name` are outside the allow-lists
            expect(users.map(keysOf)).toEqual([['age', 'first_name', 'realm'], ['age', 'first_name', 'realm']]);
            expect(keysOf(users[0]!.realm)).toEqual(['id']);

            // a fetch of the caller's own reads them before the post-fetch pass
            const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
            const output = new TypeormAdapter({ queryBuilder }).execute(query);
            const entities = await queryBuilder.getMany();

            expect(entities[0]!.realm_id).toBeDefined();
            expect(entities[0]!.realm.name).toBe('master');

            // complete() redacts them in place: the entities stay instances
            await output.complete(entities);

            expect(entities.map(keysOf)).toEqual(users.map(keysOf));
            expect(entities[0]).toBeInstanceOf(User);
            expect(entities[0]!.realm).toBeInstanceOf(Realm);
            expect(users[0]).toBeInstanceOf(User);
            expect(users[0]!.realm).toBeInstanceOf(Realm);
        });

        it('should select the required columns of a key-hydrated relation the fieldset narrows', async () => {
            const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
            const adapter = new TypeormAdapter({ queryBuilder, relations: { hydrationMode: 'key' } });
            const output = adapter.execute(parse({ fields: ['first_name', 'realm.id'], relations: ['realm'] }));
            const entities = await queryBuilder.getMany();

            expect(output.hydrate).toBeDefined();
            expect(entities[0]!.realm).toEqual({ id: expect.anything(), name: 'master' });
        });
    });

    it('should refuse a grouped query', async () => {
        const query = defineQuery({ groups: ['age'] });

        await expect(createAdapter().findMany(query)).rejects.toThrow(AdapterError);
        await expect(createAdapter().findMany(query)).rejects.toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED });
    });
});
