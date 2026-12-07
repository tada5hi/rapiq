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
    Filter,
    Filters,
    Pagination,
    Query,
    Relation,
    Relations,
    Sort,
    Sorts,
} from '@rapiq/core';
import { TypeormAdapter } from '../../src';
import { Role } from '../data/entity/role';
import { User } from '../data/entity/user';
import { createDataSource } from '../data/factory';
import { createRoleSeed } from '../data/seeder/role';
import { createUserSeed } from '../data/seeder/user';

type Step = { fields?: string[], relations?: string[] };

/**
 * #1086: a `clear: false` continuation rebuilds the select list, which
 * dropped what the joins of the earlier execute() selected.
 */
describe('issue #1086', () => {
    let dataSource: DataSource;
    let userId: number;

    beforeAll(async () => {
        dataSource = createDataSource();
        await dataSource.initialize();
        await dataSource.synchronize();

        const [admin] = await createRoleSeed(dataSource);
        const [, aston] = await createUserSeed(dataSource);

        aston.role = admin;
        await dataSource.getRepository(User).save(aston);
        await dataSource.getRepository(Role).save(admin);

        userId = aston.id;
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    async function read(steps: Step[]) {
        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        const adapter = new TypeormAdapter({ queryBuilder });

        steps.forEach((step, index) => adapter.execute(new Query({
            fields: new Fields((step.fields ?? []).map((name) => new Field(name))),
            relations: new Relations((step.relations ?? []).map((name) => new Relation(name))),
        }), index > 0 ? { clear: false } : {}));

        queryBuilder.andWhere('user.id = :id', { id: userId });

        return JSON.parse(JSON.stringify(await queryBuilder.getOneOrFail()));
    }

    it('should keep an include of the earlier execute', async () => {
        const output = await read([{ relations: ['role'] }, { fields: ['id'] }]);

        expect(output.role).toEqual(expect.objectContaining({ id: expect.any(Number), name: expect.any(String) }));
    });

    it('should keep a narrowed include of the earlier execute', async () => {
        const output = await read([{ fields: ['id', 'role.name'], relations: ['role'] }, { fields: ['first_name'] }]);

        expect(output.role).toEqual(expect.objectContaining({ id: expect.any(Number), name: expect.any(String) }));
    });

    it('should read a relation the continuation picks whole', async () => {
        const output = await read([{ fields: ['id', 'role.name'], relations: ['role'] }, { fields: ['role'] }]);

        expect(Object.keys(output.role)).toEqual(expect.arrayContaining(['id', 'name', 'realm_id']));
    });

    it('should select a relation an earlier execute joined for a filter only', async () => {
        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        const adapter = new TypeormAdapter({ queryBuilder });

        adapter.execute(new Query({ fields: new Fields([new Field('id'), new Field('role.name')]) }));
        adapter.execute(new Query({ relations: new Relations([new Relation('role')]) }), { clear: false });

        queryBuilder.andWhere('user.id = :id', { id: userId });

        const output = JSON.parse(JSON.stringify(await queryBuilder.getOneOrFail()));

        expect(output.role).toEqual(expect.objectContaining({ id: expect.any(Number), name: expect.any(String) }));
    });

    it('should not select a column twice a hook of the join selected on its own', async () => {
        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        const adapter = new TypeormAdapter({
            queryBuilder,
            relations: {
                onJoin: (_path, alias, builder) => {
                    builder.addSelect(`${alias}.name`);
                },
            },
        });

        // a filter join with the hook's column, then an include without a
        // fieldset: the select list is never rebuilt.
        adapter.execute(new Query({ filters: new Filters('and', [new Filter('eq', 'role.name', 'admin')]) }));
        adapter.execute(new Query({ relations: new Relations([new Relation('role')]) }), { clear: false });

        const alias = adapter.relations.buildAlias('role');
        const selections = queryBuilder.expressionMap.selects.map((select) => select.selection);

        expect(selections).toContain(alias);
        expect(selections).not.toContain(`${alias}.name`);
    });

    it('should keep a column a hook of the join selected under an alias of its own', async () => {
        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        const adapter = new TypeormAdapter({
            queryBuilder,
            relations: {
                onJoin: (_path, alias, builder) => {
                    builder.addSelect(`${alias}.name`, 'role_label');
                },
            },
        });

        adapter.execute(new Query({ filters: new Filters('and', [new Filter('eq', 'role.name', 'admin')]) }));
        adapter.execute(new Query({ relations: new Relations([new Relation('role')]) }), { clear: false });

        const alias = adapter.relations.buildAlias('role');
        const { selects } = queryBuilder.expressionMap;

        expect(selects.map((select) => select.selection)).toContain(alias);
        expect(selects).toContainEqual(expect.objectContaining({ selection: `${alias}.name`, aliasName: 'role_label' }));

        const [row] = await queryBuilder.getRawMany();

        expect(row).toHaveProperty('role_label');
    });

    it('should not keep the paging projection of a relation it selects whole', async () => {
        const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
        const adapter = new TypeormAdapter({ queryBuilder });

        // a paginated read sorting on a joined column projects it raw for
        // TypeORM's paging query (rapiq#1038).
        adapter.execute(new Query({
            sorts: new Sorts([new Sort('role.name', 'ASC')]),
            pagination: new Pagination(10, 0),
        }));
        adapter.execute(new Query({ relations: new Relations([new Relation('role')]) }), { clear: false });

        const alias = adapter.relations.buildAlias('role');
        const { selects } = queryBuilder.expressionMap;

        expect(selects.map((select) => select.selection)).toContain(alias);
        expect(selects.filter((select) => (select.aliasName ?? '').startsWith(`${alias}_`))).toEqual([]);

        const entities = await queryBuilder.getMany();

        expect(entities.length).toBeGreaterThan(0);
    });
});
