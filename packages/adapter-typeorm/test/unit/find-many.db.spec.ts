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
        keyResolvers: [keyTableResolver<UserAttribute>({
            target: UserAttribute,
            foreignKey: 'userId',
            condition: eq('kind', 'internal'),
            keys: ['clientId'],
            decode: (row) => row.value,
        })],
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

    it('should refuse a grouped query', async () => {
        const query = defineQuery({ groups: ['age'] });

        await expect(createAdapter().findMany(query)).rejects.toThrow(AdapterError);
        await expect(createAdapter().findMany(query)).rejects.toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED });
    });
});
