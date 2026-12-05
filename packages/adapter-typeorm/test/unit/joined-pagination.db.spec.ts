/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery, ObjectLiteral } from '@rapiq/core';
import { defineQuery, eq } from '@rapiq/core';
import type { DataSource } from 'typeorm';
import { TypeormAdapter } from '../../src';
import { Activity, ActivityTag } from '../data/entity/activity';
import { createDataSource } from '../data/factory';
import { createRealmSeed } from '../data/seeder/realm';

/**
 * TypeORM pages a joined read in two queries; the first one selects the
 * root primary key and every ORDER BY column from the original query as
 * a derived table, so both must be projected there even when the
 * fieldset leaves them out (rapiq#1038).
 */
describe('src/adapter/module.ts (joined pagination, rapiq#1038)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = createDataSource();
        await dataSource.initialize();
        await dataSource.synchronize();

        const [master] = await createRealmSeed(dataSource);

        const activities = await dataSource.getRepository(Activity).save([
            {
                name: 'first', 
                amount: 1, 
                realm_id: master!.id, 
            },
            {
                name: 'second', 
                amount: 2, 
                realm_id: null, 
            },
            {
                name: 'third', 
                amount: 3, 
                realm_id: master!.id, 
            },
        ]);

        await dataSource.getRepository(ActivityTag).save([
            { name: 'a', activity_id: activities[0]!.id },
            { name: 'b', activity_id: activities[0]!.id },
            { name: 'c', activity_id: activities[1]!.id },
            { name: 'd', activity_id: activities[2]!.id },
        ]);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const read = async (query: IQuery) => {
        const queryBuilder = dataSource.getRepository(Activity).createQueryBuilder('activity');
        const adapter = new TypeormAdapter({ queryBuilder });

        adapter.execute(query);

        return queryBuilder.getManyAndCount();
    };

    it('should page a to-one include sorted by a column outside the fieldset', async () => {
        const [rows, total] = await read(defineQuery<ObjectLiteral>({
            fields: ['id', 'name'],
            relations: ['realm'],
            sorts: ['-amount'],
            pagination: { limit: 2 },
        }));

        expect(total).toBe(3);
        expect(rows.map((row) => row.name)).toEqual(['third', 'second']);
        expect(rows[0]!.realm).toMatchObject({ name: 'master' });

        for (const row of rows) {
            // the sort column orders the page but is not served
            expect(row.amount).toBeUndefined();
        }
    });

    it('should page a to-many include with a fieldset lacking the primary key', async () => {
        const [rows, total] = await read(defineQuery<ObjectLiteral>({
            fields: ['name'],
            relations: ['tags'],
            sorts: ['-amount'],
            pagination: { limit: 2, offset: 1 },
        }));

        expect(total).toBe(3);
        expect(rows.map((row) => row.name)).toEqual(['second', 'first']);
        expect(rows.map((row) => row.tags.map((tag: ActivityTag) => tag.name).sort()))
            .toEqual([['c'], ['a', 'b']]);

        for (const row of rows) {
            expect(row.amount).toBeUndefined();
        }
    });

    it('should page sorted by a column of a narrowed relation', async () => {
        const [rows, total] = await read(defineQuery<ObjectLiteral>({
            fields: ['id', 'name', 'realm.id'],
            filters: eq('realm.name', 'master'),
            relations: ['realm'],
            sorts: ['realm.name', '-amount'],
            pagination: { limit: 2 },
        }));

        expect(total).toBe(2);
        expect(rows.map((row) => row.name)).toEqual(['third', 'first']);

        for (const row of rows) {
            expect(row.realm!.id).toBeDefined();
            expect(row.realm!.name).toBeUndefined();
        }
    });

    it('should leave a joined page that needs no projection untouched', async () => {
        const queryBuilder = dataSource.getRepository(Activity).createQueryBuilder('activity');
        const adapter = new TypeormAdapter({ queryBuilder });

        adapter.execute(defineQuery<ObjectLiteral>({
            relations: ['realm'],
            sorts: ['-amount'],
            pagination: { limit: 2 },
        }));

        // only raw projections carry an explicit output alias
        expect(queryBuilder.expressionMap.selects.filter((select) => select.aliasName)).toEqual([]);
        expect((await queryBuilder.getMany()).map((row) => row.name)).toEqual(['third', 'second']);
    });
});
