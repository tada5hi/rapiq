/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaRegistry, defineSchema } from '@rapiq/core';
import type { DataSource } from 'typeorm';
import { EntityManager } from 'typeorm';
import { isCacheError } from '../../../src';
import type { CacheInvalidationKeyValueTable } from '../../../src/typeorm';
import { CacheInvalidationSubscriber } from '../../../src/typeorm';
import {
    ArticleAttributeEntity,
    ArticleEntity,
    ArticleLabelEntity,
    RealmEntity,
    RoleAttributeEntity,
    RoleEntity,
    RoleFlagEntity,
    resolveSchemaName,
} from '../../data/entity';
import { createDataSource } from '../../data/factory';
import { registry } from '../../data/schema';

describe('src/typeorm/module.ts (key-value tables)', () => {
    let dataSource : DataSource;

    let calls : string[][];

    let errors : unknown[];

    async function setup(
        keyValueTables: CacheInvalidationKeyValueTable[],
        schemas: SchemaRegistry = registry,
        report = true,
    ) {
        const subscriber = new CacheInvalidationSubscriber({
            cache: {
                invalidate: async (tags) => {
                    calls.push(tags);
                },
            },
            registry: schemas,
            resolveSchemaName,
            keyValueTables,
            ...(report ? {
                onError: (e: unknown) => {
                    errors.push(e);
                },
            } : {}),
        });

        dataSource = await createDataSource([subscriber]);

        await dataSource.getRepository(RealmEntity).insert({ id: 'x', name: 'master' });
        await dataSource.getRepository(RealmEntity).insert({ id: 'y', name: 'tenant' });
        await dataSource.getRepository(ArticleEntity).insert({ id: 'a1', title: 'first' });
        await dataSource.getRepository(ArticleEntity).insert({ id: 'a2', title: 'second' });
        await dataSource.getRepository(RoleEntity).insert({
            id: 'r1',
            name: 'admin',
            realmId: 'x',
        });

        calls = [];
    }

    beforeEach(() => {
        calls = [];
        errors = [];
    });

    afterEach(async () => {
        if (dataSource && dataSource.isInitialized) {
            await dataSource.destroy();
        }
    });

    describe('a parent with an id index', () => {
        beforeEach(async () => {
            await setup([
                { target: ArticleAttributeEntity, foreignKey: 'articleId' },
                { target: RoleAttributeEntity, foreignKey: 'role_id' },
            ]);
        });

        it('should bump the parent on an insert', async () => {
            await dataSource.getRepository(ArticleAttributeEntity).save({
                id: 'aa1',
                name: 'clientId',
                value: 'c1',
                articleId: 'a1',
            });

            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining([
                'article',
                'article:a1',
                'article:id=a1',
            ]));
            expect(errors).toEqual([]);
        });

        it('should bump the parent on an update and a remove', async () => {
            const repository = dataSource.getRepository(ArticleAttributeEntity);

            await repository.save({
                id: 'aa1',
                name: 'clientId',
                value: 'c1',
                articleId: 'a1',
            });
            calls = [];

            const row = await repository.findOneByOrFail({ id: 'aa1' });

            row.value = 'c2';
            await repository.save(row);

            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining(['article', 'article:a1']));

            calls = [];
            await repository.remove(row);

            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining(['article', 'article:a1']));
            expect(errors).toEqual([]);
        });

        it('should bump the old and the new parent of a moved row', async () => {
            const repository = dataSource.getRepository(ArticleAttributeEntity);

            await repository.save({
                id: 'aa1',
                name: 'clientId',
                value: 'c1',
                articleId: 'a1',
            });
            calls = [];

            const row = await repository.findOneByOrFail({ id: 'aa1' });

            row.articleId = 'a2';
            await repository.save(row);

            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining([
                'article',
                'article:a1',
                'article:a2',
            ]));
        });

        it('should bump the parent collection alone for a criteria delete', async () => {
            await dataSource.getRepository(ArticleAttributeEntity).save({
                id: 'aa1',
                name: 'clientId',
                value: 'c1',
                articleId: 'a1',
            });
            calls = [];

            await dataSource.getRepository(ArticleAttributeEntity).delete({ name: 'clientId' });

            expect(calls).toEqual([['article']]);
        });

        it('should bump the parent once, after the outermost commit', async () => {
            await dataSource.transaction(async (manager) => {
                await manager.save(ArticleAttributeEntity, {
                    id: 'aa1',
                    name: 'clientId',
                    value: 'c1',
                    articleId: 'a1',
                });

                expect(calls).toHaveLength(0);
            });

            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining(['article', 'article:a1']));
        });

        it('should bump the scoped tags of a parent loaded in the same transaction', async () => {
            await dataSource.transaction(async (manager) => {
                // raw SQL fires no hook: the tags below come from the
                // attribute write, which must see the uncommitted role.
                await manager.query(
                    'INSERT INTO "role" ("id", "name", "realm_id") VALUES (?, ?, ?)',
                    ['r2', 'guest', 'y'],
                );

                await manager.save(RoleAttributeEntity, {
                    id: 'ra1',
                    name: 'clientId',
                    value: 'c1',
                    roleId: 'r2',
                });
            });

            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining([
                'role',
                'role:r2',
                'role:id=r2',
                'role:realmId=y',
            ]));
        });

        it('should bump the scoped tags of a soft-deleted parent', async () => {
            await dataSource.getRepository(RoleEntity).softDelete({ id: 'r1' });
            calls = [];

            await dataSource.getRepository(RoleAttributeEntity).save({
                id: 'ra1',
                name: 'clientId',
                value: 'c1',
                roleId: 'r1',
            });

            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining([
                'role',
                'role:r1',
                'role:realmId=x',
            ]));
        });
    });

    it('should build the parent reference of a relation-only foreign key from the related key', async () => {
        await setup([{ target: RoleFlagEntity, foreignKey: 'role_id' }]);

        await dataSource.getRepository(RoleFlagEntity).save({
            id: 'rf1',
            name: 'clientId',
            value: 'c1',
            role: { id: 'r1' },
        });

        expect(calls).toHaveLength(1);
        expect(calls[0]).toEqual(expect.arrayContaining([
            'role',
            'role:r1',
            'role:id=r1',
            'role:realmId=x',
        ]));
        expect(calls[0]!.some((tag) => tag.includes('[object Object]'))).toBe(false);
        expect(errors).toEqual([]);
    });

    it('should bump the parent without loading it when its schema leads no index', async () => {
        const bare = new SchemaRegistry();

        bare.add(defineSchema({ name: 'article', fields: { allowed: ['id', 'title'] } }));

        await setup([{ target: ArticleAttributeEntity, foreignKey: 'articleId' }], bare);

        // the fixture inserts of realm and role find no schema in `bare`
        errors = [];

        const findOne = vi.spyOn(EntityManager.prototype, 'findOne');

        try {
            await dataSource.getRepository(ArticleAttributeEntity).save({
                id: 'aa1',
                name: 'clientId',
                value: 'c1',
                articleId: 'a1',
            });

            expect(findOne).not.toHaveBeenCalled();
        } finally {
            findOne.mockRestore();
        }

        expect(calls).toHaveLength(1);
        expect(calls[0]).toEqual(expect.arrayContaining(['article', 'article:a1']));
        expect(calls[0]!.some((tag) => tag.includes('='))).toBe(false);
        expect(errors).toEqual([]);
    });

    it('should report a foreign key without a many-to-one once and keep the write', async () => {
        await setup([{ target: ArticleAttributeEntity, foreignKey: 'missing' }]);

        const repository = dataSource.getRepository(ArticleAttributeEntity);

        await repository.save({
            id: 'aa1',
            name: 'clientId',
            value: 'c1',
            articleId: 'a1',
        });
        await repository.save({
            id: 'aa2',
            name: 'department',
            value: 'd1',
            articleId: 'a1',
        });

        expect(errors).toHaveLength(1);
        expect(isCacheError(errors[0])).toBe(true);
        expect(calls).toEqual([]);
        expect(await repository.countBy({ articleId: 'a1' })).toEqual(2);
    });
    describe('a foreign key that is a plain column (#1019)', () => {
        it('should bump the parent the descriptor names', async () => {
            await setup([{
                target: ArticleLabelEntity,
                foreignKey: 'articleId',
                parent: ArticleEntity,
            }]);

            const repository = dataSource.getRepository(ArticleLabelEntity);

            await repository.save({
                id: 'al1',
                name: 'clientId',
                value: 'c1',
                articleId: 'a1',
            });

            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining([
                'article',
                'article:a1',
                'article:id=a1',
            ]));

            calls = [];

            const row = await repository.findOneByOrFail({ id: 'al1' });

            await repository.remove(row);

            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining(['article', 'article:a1']));
            expect(errors).toEqual([]);
        });

        it('should accept the database name and a non-primary parent key', async () => {
            await setup([{
                target: ArticleLabelEntity,
                foreignKey: 'article_id',
                parent: ArticleEntity,
                parentKey: 'title',
            }]);

            await dataSource.getRepository(ArticleLabelEntity).save({
                id: 'al1',
                name: 'clientId',
                value: 'c1',
                articleId: 'second',
            });

            // the parent is loaded by its title to learn its record tag.
            expect(calls).toHaveLength(1);
            expect(calls[0]).toEqual(expect.arrayContaining(['article', 'article:a2']));
            expect(errors).toEqual([]);
        });

        it('should report a plain column without a parent once', async () => {
            await setup([{ target: ArticleLabelEntity, foreignKey: 'articleId' }]);

            const repository = dataSource.getRepository(ArticleLabelEntity);

            await repository.save({
                id: 'al1',
                name: 'clientId',
                value: 'c1',
                articleId: 'a1',
            });
            await repository.save({
                id: 'al2',
                name: 'department',
                value: 'd1',
                articleId: 'a1',
            });

            expect(errors).toHaveLength(1);
            expect(isCacheError(errors[0])).toBe(true);
            expect(calls).toEqual([]);
        });

        it('should fail the write when no onError takes the report', async () => {
            await setup([{ target: ArticleLabelEntity, foreignKey: 'articleId' }], registry, false);

            const repository = dataSource.getRepository(ArticleLabelEntity);

            let error : unknown;

            try {
                await repository.save({
                    id: 'al1',
                    name: 'clientId',
                    value: 'c1',
                    articleId: 'a1',
                });
            } catch (e) {
                error = e;
            }

            expect(isCacheError(error)).toBe(true);
            // the save transaction rolled back: no stale parent behind it.
            expect(await repository.countBy({ articleId: 'a1' })).toEqual(0);
        });
    });
});
