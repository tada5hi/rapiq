/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DataSource } from 'typeorm';
import { Field, Fields, Query } from '@rapiq/core';
import { TypeormAdapter } from '../../src';
import { User } from '../data/entity/user';
import { createDataSource } from '../data/factory';
import { createRealmSeed } from '../data/seeder/realm';
import { createUserSeed } from '../data/seeder/user';

/**
 * #1072: a narrowed select without the primary key must still read every
 * row, even when the selected columns of the rows are equal. TypeORM
 * (since 1.1, the adapter's minimum peer version) groups the rows of an
 * alias without a selected primary key by row; this pins that guarantee,
 * since the adapter adds no key of its own to a narrowed root select.
 * Every user shares one realm here.
 */
describe('issue #1072', () => {
    let dataSource: DataSource;

    beforeAll(async () => {
        dataSource = createDataSource();
        await dataSource.initialize();
        await dataSource.synchronize();

        const [master] = await createRealmSeed(dataSource);
        const users = await createUserSeed(dataSource);

        for (const user of users) {
            user.realm = master;
        }

        await dataSource.getRepository(User).save(users);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const query = (fields: string[]) => new Query({ fields: new Fields(fields.map((name) => new Field(name))) });

    // an entity carries its unselected properties as undefined
    const keysOf = (entity: object) => Object.keys(JSON.parse(JSON.stringify(entity))).sort();

    it('should read every row of a fieldset without the primary key', async () => {
        const total = await dataSource.getRepository(User).count();
        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');

        // TypeORM groups the rows of a joined read by the primary key: a
        // join of the caller's own (a tenant condition, say) suffices.
        queryBuilder.leftJoin('user.realm', 'realm');

        const records = await new TypeormAdapter({ queryBuilder }).findMany(query(['realm_id']));

        expect(total).toBeGreaterThan(1);
        expect(records).toHaveLength(total);
        expect(records.every((record) => keysOf(record).join() === 'realm_id')).toBe(true);
    });
});
