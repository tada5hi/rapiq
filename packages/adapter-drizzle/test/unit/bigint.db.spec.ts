/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineRelations } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { 
    bigint, 
    integer, 
    pgTable, 
    text, 
} from 'drizzle-orm/pg-core';
import pg from 'pg';
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { Datamodel } from '../../src';
import { DrizzleAdapter, defineMetadata } from '../../src';

const ledgers = pgTable('ledgers', {
    id: integer('id').primaryKey(),
    seq: bigint('seq', { mode: 'bigint' }).notNull(),
    name: text('name').notNull(),
});

const relations = defineRelations({ ledgers }, () => ({}));

const datamodel : Datamodel = {
    ledgers: {
        columns: {
            id: { dataType: 'number int32', primary: true },
            seq: { dataType: 'bigint int64' },
            name: { dataType: 'string' },
        },
    },
};

/**
 * Two values one apart past 2^53: a JS number cannot tell them apart,
 * a `BigInt` operand must.
 */
const ROWS : [number, string, string][] = [
    [1, 'nine', '9'],
    [2, 'ten', '10'],
    [3, 'lower', '9007199254740992'],
    [4, 'upper', '9007199254740993'],
    [5, 'max', '9223372036854775807'],
];

const enabled = (process.env.DB_TYPE || '').toLowerCase().startsWith('postgres');

const suite = enabled ? describe : describe.skip;

suite('engine: bigint field type (postgres)', () => {
    const adapter = new DrizzleAdapter({ provider: 'pg', metadata: defineMetadata(datamodel, 'ledgers') });

    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'ledger',
        types: { seq: 'bigint' },
        filters: { allowed: ['seq'] },
    }));

    const parser = new SimpleParser(registry);

    let pool : pg.Pool;
    let db : ReturnType<typeof drizzle<typeof relations>>;

    beforeAll(async () => {
        pool = new pg.Pool({
            host: process.env.DB_HOST || '127.0.0.1',
            port: Number(process.env.DB_PORT || '5432'),
            user: process.env.DB_USERNAME || 'postgres',
            password: process.env.DB_PASSWORD || 'start123',
            database: process.env.DB_DATABASE || 'test',
        });

        db = drizzle({ client: pool, relations });

        await pool.query('drop table if exists ledgers');
        await pool.query('create table ledgers (id integer primary key, seq bigint not null, name text not null)');

        for (const row of ROWS) {
            await pool.query('insert into ledgers (id, name, seq) values ($1, $2, $3)', row);
        }
    });

    afterAll(async () => {
        if (!pool) {
            return;
        }

        await pool.query('drop table if exists ledgers');
        await pool.end();
    });

    const select = async (filter: Record<string, unknown>) => {
        const query = parser.parse({ filters: filter }, { schema: 'ledger' });
        const { config } = adapter.execute(query);
        const found = await db.query.ledgers.findMany(config);

        return found
            .sort((a, b) => a.id - b.id)
            .map((record) => record.name);
    };

    it('should match the one row a value past 2^53 names', async () => {
        expect(await select({ seq: '9007199254740993' })).toEqual(['upper']);
        expect(await select({ seq: '9007199254740992' })).toEqual(['lower']);
        expect(await select({ seq: '9223372036854775807' })).toEqual(['max']);
    });

    it('should order numerically and match list membership exactly', async () => {
        expect(await select({ seq: '>9' })).toEqual(['ten', 'lower', 'upper', 'max']);
        expect(await select({ seq: '10,9007199254740993' })).toEqual(['ten', 'upper']);
        expect(await select({ seq: '!9007199254740993' })).toEqual(['nine', 'ten', 'lower', 'max']);
    });
});
