/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Filter } from '@rapiq/core';
import { SchemaRegistry } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import { PrismaAdapter, defineMetadata, defineSchemaWithModel } from '../../src';
import type { TestDatabase } from '../data/client';
import { createDatabase } from '../data/client';
import { datamodel } from '../data/datamodel';
import type { User } from '../data/type';

const user = (id: number, name: string, createdAt: string | null) : User => ({
    id,
    first_name: name,
    last_name: name,
    email: `${name}@example.com`,
    age: 20,
    address: null,
    created_at: createdAt ? new Date(createdAt) : null,
    realm_id: null,
    realm: null,
    items: [],
});

describe('date field type (prisma engine)', () => {
    let database : TestDatabase;
    let adapter : PrismaAdapter;
    let parser : SimpleParser;

    beforeAll(async () => {
        database = await createDatabase([
            user(1, 'Caleb', '2026-08-20T09:00:00.000Z'),
            user(2, 'Aston', '2026-08-23T10:16:44.000Z'),
            user(3, 'Nobody', null),
        ]);

        const registry = new SchemaRegistry();

        registry.add(defineSchemaWithModel(datamodel, 'User', {
            name: 'user',
            types: 'inherit',
            filters: { allowed: ['created_at'] },
        }));

        parser = new SimpleParser(registry);
        adapter = new PrismaAdapter({
            provider: database.provider,
            metadata: defineMetadata(datamodel, 'User'),
        });
    }, 120_000);

    afterAll(async () => {
        await database.destroy();
    });

    const select = async (value: unknown) => {
        const query = parser.parse({ filters: { created_at: value } }, { schema: 'user' });

        expect((query.filters.value[0] as Filter).value).toBeInstanceOf(Date);

        const rows : { first_name: string }[] = await database.client.user.findMany({
            where: adapter.execute(query).args.where,
            orderBy: { id: 'asc' },
            select: { first_name: true },
        });

        return rows.map((row) => row.first_name);
    };

    it('should bind the Date a derived date field casts to', async () => {
        expect(await select('>=2026-08-23T02:00:00+02:00')).toEqual(['Aston']);
        expect(await select('<2026-08-23')).toEqual(['Caleb']);
        expect(await select('2026-08-23T10:16:44.000Z')).toEqual(['Aston']);
        expect(await select('!2026-08-23T10:16:44.000Z')).toEqual(['Caleb', 'Nobody']);
    });
});
