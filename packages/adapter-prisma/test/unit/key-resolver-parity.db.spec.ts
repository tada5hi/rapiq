/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, IQuery, ObjectLiteral } from '@rapiq/core';
import { defineKeyResolvers, eq } from '@rapiq/core';
import { applyQuery, keyRowsResolver } from '@rapiq/adapter-memory';
import { PrismaAdapter, defineMetadata, keyRelationResolver } from '../../src';
import type { TestDatabase } from '../data/client';
import { createDatabase } from '../data/client';
import { keyValueDatamodel } from '../data/datamodel';
import type { User } from '../data/type';
import type { KeyResolverParityCase } from '../../../adapter-memory/test/data/key-resolver-parity';
import {
    buildKeyResolverParityQuery,
    buildKeyResolverParityRecords,
    createKeyResolverParitySchema,
    keyResolverParityCases,
    keyResolverParityData,
    keyResolverParitySettingsCondition,
    projectKeyResolverParityRecords,
} from '../../../adapter-memory/test/data/key-resolver-parity';

/**
 * The key resolver parity cases executed by a real prisma engine and
 * measured against `@rapiq/adapter-memory` over the same rows: the same
 * query must select, page and mount the same values.
 */
describe('key resolver parity (prisma vs memory)', () => {
    const {
        realms, 
        users, 
        items, 
    } = keyResolverParityData;

    // the columns the prisma fixture carries beyond the parity tables.
    const ignore = {
        users: ['first_name', 'last_name', 'age', 'address', 'created_at'],
        realms: ['description'],
        items: ['color', 'realm_id'],
    };

    let database : TestDatabase;

    beforeAll(async () => {
        const records : User[] = users.map((user) => {
            const realm = realms.find((item) => item.id === user.realm_id);

            return {
                ...user,
                first_name: `first-${user.id}`,
                last_name: `last-${user.id}`,
                age: 20 + user.id,
                address: null,
                created_at: null,
                realm: realm ? { ...realm, description: null } : null,
                items: [],
            };
        });

        database = await createDatabase(records);

        for (const item of items) {
            await database.client.item.create({ data: item });
        }

        await database.client.userSetting.createMany({ data: keyResolverParityData.user_settings });
        await database.client.userAttribute.createMany({ data: keyResolverParityData.user_attributes });
    }, 120_000);

    afterAll(async () => {
        await database.destroy();
    });

    const runPrisma = async (root: KeyResolverParityCase['root'], query: IQuery) => {
        const model = root === 'users' ? 'user' : 'item';
        const adapter = new PrismaAdapter({
            model: database.client[model],
            provider: database.provider,
            metadata: defineMetadata(keyValueDatamodel, model === 'user' ? 'User' : 'Item'),
            // one map for every model: a resolver serves the user records
            // wherever a query reaches them.
            keyResolvers: defineKeyResolvers({
                user: [
                    keyRelationResolver({
                        relation: 'settings',
                        keys: ['locale', 'theme'],
                        condition: keyResolverParitySettingsCondition,
                    }),
                    keyRelationResolver({
                        relation: 'attributeRows',
                        prefix: 'attributes',
                    }),
                ],
            }),
            ...createKeyResolverParitySchema(root),
        });

        // the runner: findMany, hydrate and the field condition pass
        return adapter.findMany(query);
    };

    const runMemory = (root: KeyResolverParityCase['root'], query: IQuery) => applyQuery(query, buildKeyResolverParityRecords(root), {
        ...createKeyResolverParitySchema(root),
        keyResolvers: defineKeyResolvers({
            user: [
                keyRowsResolver({
                    rows: keyResolverParityData.user_settings,
                    foreignKey: 'user_id',
                    keys: ['locale', 'theme'],
                    condition: keyResolverParitySettingsCondition,
                }),
                keyRowsResolver({
                    rows: keyResolverParityData.user_attributes,
                    foreignKey: 'user_id',
                    prefix: 'attributes',
                }),
            ],
        }),
    }).data;

    it.each(keyResolverParityCases.map((item) => [`${item.id} ${item.label}`, item] as const))('%s', async (_name, parityCase) => {
        const query = buildKeyResolverParityQuery(parityCase.input);
        const engine = projectKeyResolverParityRecords(await runPrisma(parityCase.root, query), parityCase, ignore);
        const memory = projectKeyResolverParityRecords(runMemory(parityCase.root, query), parityCase);

        expect(engine).toEqual(memory);
        expect(engine).toEqual(parityCase.expected);
    });

    it.each<[string, ICondition, number[]]>([
        ['a row the resolver condition excludes', eq('theme', 'light'), []],
        ['a root name', eq('locale', 'de'), [1]],
    ])('should select the users of %s as memory does', async (_name, filters, expected) => {
        const input = { fields: ['id'], filters };
        const query = buildKeyResolverParityQuery(input);
        const ids = (records: ObjectLiteral[]) => records.map((record) => record.id);

        expect(ids(await runPrisma('users', query))).toEqual(expected);
        expect(ids(runMemory('users', query))).toEqual(expected);
    });

    it('should fold the case of a string operand where the connector can', async () => {
        const query = buildKeyResolverParityQuery({ fields: ['id'], filters: eq('locale', 'DE') });
        const ids = (await runPrisma('users', query)).map((record) => record.id);

        // sqlite has no `mode: 'insensitive'`: the documented limitation.
        expect(ids).toEqual(database.provider === 'sqlite' ? [] : [1]);
    });
});
