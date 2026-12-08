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
import { TypeormAdapter, keyTableResolver } from '../../src';
import { AccountSetting, Vault, VaultKey } from '../data/entity/account';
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
            entities: [Vault, VaultKey, AccountSetting],
        } as DataSourceOptions);
        await dataSource.initialize();
        await dataSource.synchronize();

        const [vault] = await dataSource.getRepository(Vault).save([{ code: 'acme', label: 'Acme vault' }]);

        await dataSource.getRepository(AccountSetting).save([{
            accountCode: 'acme',
            name: 'color',
            value: 'red',
        }]);

        await dataSource.getRepository(VaultKey).save([{
            label: 'one',
            code: 'zeta',
            vault_id: vault!.id,
        }]);
    });

    const vaults = (options: { keys?: boolean } = {}) => {
        const queryBuilder = dataSource.getRepository(Vault).createQueryBuilder('vault');
        const adapter = new TypeormAdapter({
            queryBuilder,
            schema: 'vault',
            registry,
            ...(options.keys ? {
                keyResolvers: {
                    vault: [keyTableResolver<AccountSetting>({
                        target: AccountSetting,
                        foreignKey: 'accountCode',
                        reference: 'code',
                        keys: ['color'],
                        decode: (row) => row.value,
                    })],
                },
            } : {}),
        });

        return { adapter, queryBuilder };
    };

    it('should keep a required column a key load needs as well until the strip', async () => {
        // the load keys on the select: false `code`: it selects the
        // column first, and the loads must leave it for the strip.
        const { adapter, queryBuilder } = vaults({ keys: true });
        const output = adapter.execute(parser.parse({}, { schema: 'vault' }));
        const entities = await queryBuilder.getMany();

        await output.hydrate(entities);

        expect(entities.map((entity) => [entity.code, (entity as ObjectLiteral).color])).toEqual([['acme', 'red']]);

        await output.complete(entities);

        expect(entities).toEqual([{
            id: expect.anything(),
            label: 'Acme vault',
            color: 'red',
        }]);
    });

    it('should strip a required column again when the builder is read twice', async () => {
        const query = parser.parse({}, { schema: 'vault' });
        const { adapter } = vaults();

        for (const clear of [true, false]) {
            expect(await adapter.findMany(query, { clear })).toEqual([{ id: expect.anything(), label: 'Acme vault' }]);
        }

        // execute() of one read, findMany() of the next
        const second = vaults();

        second.adapter.execute(query);
        expect(await second.adapter.findMany(query)).toEqual([{ id: expect.anything(), label: 'Acme vault' }]);

        // a builder whose key load added the column on an earlier read
        const third = vaults({ keys: true });

        await third.adapter.findMany(query);

        const output = third.adapter.execute(query);
        const entities = await third.queryBuilder.getMany();

        await output.complete(entities);

        expect(entities.every((entity) => !('code' in entity))).toBe(true);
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
