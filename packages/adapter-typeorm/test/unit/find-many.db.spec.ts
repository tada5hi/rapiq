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
    Sort,
    Sorts,
    defineQuery,
    eq,
} from '@rapiq/core';
import type { DataSource } from 'typeorm';
import { TypeormAdapter, keyTableResolver } from '../../src';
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
    const hidden = (name: string) => new Field(name, undefined, undefined, undefined, true);

    it('should fetch a hidden field and remove it from the result', async () => {
        const query = new Query({
            fields: new Fields([new Field('id'), hidden('age')]),
            sorts: new Sorts([new Sort('age')]),
        });

        const users = await createAdapter().findMany<User>(query);

        expect(users.map(keysOf)).toEqual([['id'], ['id']]);

        // a fetch of the caller's own reads it
        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        const output = new TypeormAdapter({ queryBuilder }).execute(query);
        const entities = await queryBuilder.getMany();

        await output.hydrate(entities);

        expect(entities.map((user) => user.age)).toEqual([18, 60]);
    });

    it('should let a hidden field drive a field condition', async () => {
        const [users] = await createAdapter().findManyAndCount<User>(new Query({
            fields: new Fields([new Field('id'), new Field('email', undefined, eq('age', 60)), hidden('age')]),
            sorts: new Sorts([new Sort('age')]),
        }));

        expect(users.map(keysOf)).toEqual([['id'], ['email', 'id']]);
    });

    it('should refuse a grouped query', async () => {
        const query = defineQuery({ groups: ['age'] });

        await expect(createAdapter().findMany(query)).rejects.toThrow(AdapterError);
        await expect(createAdapter().findMany(query)).rejects.toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED });
    });
});
