/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DataSource } from 'typeorm';
import {
    Field,
    Fields,
    Query,
    Relation,
    Relations,
} from '@rapiq/core';
import { TypeormAdapter } from '../../src';
import { Role } from '../data/entity/role';
import { User } from '../data/entity/user';
import { createDataSource } from '../data/factory';
import { createRealmSeed } from '../data/seeder/realm';
import { createRoleSeed } from '../data/seeder/role';
import { createUserSeed } from '../data/seeder/user';

/**
 * #1075: a field naming a relation itself hydrates the whole relation,
 * as every other adapter reads it, whatever else the fieldset picks of it.
 */
describe('a relation a field names itself (#1075)', () => {
    let dataSource: DataSource;
    let userId: number;

    beforeAll(async () => {
        dataSource = createDataSource();
        await dataSource.initialize();
        await dataSource.synchronize();

        const [master] = await createRealmSeed(dataSource);
        const [admin] = await createRoleSeed(dataSource);

        admin.realm = master;
        await dataSource.getRepository(Role).save(admin);

        const [, aston] = await createUserSeed(dataSource);

        aston.role = admin;
        await dataSource.getRepository(User).save(aston);

        userId = aston.id;
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    async function read(fields: string[], relations: string[] = []) {
        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');

        new TypeormAdapter({ queryBuilder }).execute(new Query({
            fields: new Fields(fields.map((name) => new Field(name))),
            relations: new Relations(relations.map((name) => new Relation(name))),
        }));

        queryBuilder.andWhere('user.id = :id', { id: userId });

        const entity = await queryBuilder.getOneOrFail();

        return JSON.parse(JSON.stringify(entity));
    }

    it('should hydrate the whole relation', async () => {
        const output = await read(['id', 'role']);

        expect(output).toEqual({
            id: userId,
            role: expect.objectContaining({ id: expect.any(Number), name: expect.any(String) }),
        });
        expect(Object.keys(output.role)).toEqual(expect.arrayContaining(['id', 'name', 'realm_id']));
    });

    it('should hydrate the whole relation next to a column of it', async () => {
        const output = await read(['id', 'role', 'role.name']);

        expect(Object.keys(output.role)).toEqual(expect.arrayContaining(['id', 'name', 'realm_id']));
    });

    it('should hydrate a relation of a relation whole', async () => {
        const output = await read(['id', 'role.id', 'role.realm']);

        expect(output.role.id).toEqual(expect.any(Number));
        expect(output.role).not.toHaveProperty('name');
        expect(output.role.realm).toEqual(expect.objectContaining({ id: expect.any(Number), name: 'master' }));
    });

    it('should read the same as a pick-free include', async () => {
        expect(await read(['id', 'role'])).toEqual(await read(['id'], ['role']));
    });

    it('should hydrate a relation of a relation whole without a column of the relation', async () => {
        const output = await read(['id', 'role.realm']);

        expect(output.role.realm).toEqual(expect.objectContaining({ id: expect.any(Number), name: 'master' }));
        expect(output.role).not.toHaveProperty('name');
    });

    it('should narrow the root to its primary key for a fieldset of relations only', async () => {
        const output = await read(['role']);

        expect(Object.keys(output).sort()).toEqual(['id', 'role']);
        expect(output.role).toEqual(expect.objectContaining({ name: expect.any(String) }));
    });
});
