/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { DataSource, DataSourceOptions } from 'typeorm';
import { TypeormAdapter } from '../../src';
import { Vault, VaultKey } from '../data/entity/account';
import { createDataSource, createDataSourceOptions } from '../data/factory';

/**
 * A required column that is `select: false` on a level read whole (no
 * fieldset narrows it): the alias-wide selection leaves it out, so the
 * adapter selects it for the read and removes it after the post-fetch
 * pass, as a whole read returns (#1105).
 */
describe('src/adapter/module.ts (select: false required columns)', () => {
    let dataSource : DataSource;

    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'vault',
        fields: { required: ['code'] },
    }));
    registry.add(defineSchema<ObjectLiteral>({
        name: 'vaultKey',
        relations: { allowed: ['vault'] },
    }));

    const parser = new SimpleParser(registry);

    beforeAll(async () => {
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            entities: [Vault, VaultKey],
        } as DataSourceOptions);
        await dataSource.initialize();
        await dataSource.synchronize();

        const [vault] = await dataSource.getRepository(Vault).save([{ code: 'acme', label: 'Acme vault' }]);

        await dataSource.getRepository(VaultKey).save([{
            label: 'one',
            code: 'zeta',
            vault_id: vault!.id,
        }]);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    it('should fetch a required select: false column of a root read whole', async () => {
        const query = parser.parse({}, { schema: 'vault' });

        const queryBuilder = dataSource.getRepository(Vault).createQueryBuilder('vault');
        const output = new TypeormAdapter({
            queryBuilder, 
            schema: 'vault', 
            registry, 
        }).execute(query);
        const entities = await queryBuilder.getMany();

        await output.hydrate(entities);

        expect(entities.map((entity) => entity.code)).toEqual(['acme']);

        const vaults = await new TypeormAdapter({
            queryBuilder: dataSource.getRepository(Vault).createQueryBuilder('vault'),
            schema: 'vault',
            registry,
        }).findMany<Vault>(query);

        expect(vaults).toEqual([{ id: expect.anything(), label: 'Acme vault' }]);
    });

    it('should fetch a required select: false column of a relation hydrated whole', async () => {
        const query = parser.parse({ relations: ['vault'] }, { schema: 'vaultKey' });

        const queryBuilder = dataSource.getRepository(VaultKey).createQueryBuilder('vaultKey');
        const output = new TypeormAdapter({
            queryBuilder, 
            schema: 'vaultKey', 
            registry, 
        }).execute(query);
        const entities = await queryBuilder.getMany();

        await output.hydrate(entities);

        expect(entities.map((entity) => entity.vault?.code)).toEqual(['acme']);

        const keys = await new TypeormAdapter({
            queryBuilder: dataSource.getRepository(VaultKey).createQueryBuilder('vaultKey'),
            schema: 'vaultKey',
            registry,
        }).findMany<VaultKey>(query);

        expect(keys[0]!.vault).toEqual({ id: expect.anything(), label: 'Acme vault' });
        expect(keys[0]!.code).toBe('zeta');
    });
});
