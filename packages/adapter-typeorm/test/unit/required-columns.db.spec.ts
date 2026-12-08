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

    it('should hydrate a relation two rows reach as two objects', async () => {
        // the in-place redaction of complete() relies on no row sharing
        // a related object with another; an object shared all the same
        // loses what either row denies.
        const [vault] = await dataSource.getRepository(Vault).find();
        const extra = await dataSource.getRepository(VaultKey).save({
            label: 'two',
            code: null,
            vault_id: vault!.id,
        });

        const queryBuilder = dataSource.getRepository(VaultKey).createQueryBuilder('vaultKey');
        const output = new TypeormAdapter({
            queryBuilder,
            schema: 'vaultKey',
            registry,
        }).execute(parser.parse({ relations: ['vault'] }, { schema: 'vaultKey' }));
        const entities = await queryBuilder.getMany();

        await dataSource.getRepository(VaultKey).delete(extra.id);

        expect(entities).toHaveLength(2);
        expect(entities[0]!.vault).not.toBe(entities[1]!.vault);

        await output.complete(entities);

        expect(entities.map((entity) => entity.vault)).toEqual([
            { id: vault!.id, label: 'Acme vault' },
            { id: vault!.id, label: 'Acme vault' },
        ]);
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

        expect(entities.map((entity) => entity.code)).toEqual(['acme']);

        await output.complete(entities);

        expect(entities).toEqual([{ id: expect.anything(), label: 'Acme vault' }]);
        expect(entities[0]).toBeInstanceOf(Vault);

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

        expect(entities.map((entity) => entity.vault?.code)).toEqual(['acme']);

        await output.complete(entities);

        expect(entities[0]!.vault).toEqual({ id: expect.anything(), label: 'Acme vault' });
        expect(entities[0]!.vault).toBeInstanceOf(Vault);

        const keys = await new TypeormAdapter({
            queryBuilder: dataSource.getRepository(VaultKey).createQueryBuilder('vaultKey'),
            schema: 'vaultKey',
            registry,
        }).findMany<VaultKey>(query);

        expect(keys[0]!.vault).toEqual({ id: expect.anything(), label: 'Acme vault' });
        expect(keys[0]!.code).toBe('zeta');
    });
});
