/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineRelations, getColumns } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import {
    date,
    integer,
    pgTable,
    text,
    timestamp,
} from 'drizzle-orm/pg-core';
import pg from 'pg';
import type { Filter } from '@rapiq/core';
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { Datamodel } from '../../src';
import { DrizzleAdapter, assertSchemaMatchesTable, defineMetadata } from '../../src';

const events = pgTable('date_events', {
    id: integer('id').primaryKey(),
    name: text('name').notNull(),
    at: timestamp('at', { withTimezone: true }),
    stamp: timestamp('stamp', { mode: 'string' }),
    day: date('day'),
});

const relations = defineRelations({ events }, () => ({}));

const columns : Record<string, { dataType: string }> = {};

for (const [key, column] of Object.entries(getColumns(events))) {
    columns[key] = { dataType: column.dataType };
}

const datamodel : Datamodel = { events: { columns } };

const ROWS : [number, string, string, string, string][] = [
    [1, 'early', '2026-08-20T09:00:00.000Z', '2026-08-20 09:00:00', '2026-08-20'],
    [2, 'late', '2026-08-23T10:16:44.000Z', '2026-08-23 10:16:44', '2026-08-23'],
];

const enabled = (process.env.DB_TYPE || '').toLowerCase().startsWith('postgres');

const suite = enabled ? describe : describe.skip;

suite('engine: date field types (postgres)', () => {
    const adapter = new DrizzleAdapter({ provider: 'pg', metadata: defineMetadata(datamodel, 'events') });

    const schema = defineSchema({
        name: 'event',
        types: {
            at: 'date',
            stamp: { type: 'string', format: 'date-time' },
            day: { type: 'string', format: 'date' },
        },
        filters: { allowed: ['at', 'stamp', 'day'] },
    });

    const registry = new SchemaRegistry();

    registry.add(schema);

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

        await pool.query('drop table if exists date_events');
        await pool.query(
            'create table date_events (id integer primary key, name text not null, ' +
            'at timestamptz, stamp timestamp, day date)',
        );

        for (const row of ROWS) {
            await pool.query('insert into date_events (id, name, at, stamp, day) values ($1, $2, $3, $4, $5)', row);
        }
    });

    afterAll(async () => {
        if (!pool) {
            return;
        }

        try {
            await pool.query('drop table if exists date_events');
        } finally {
            await pool.end();
        }
    });

    const select = async (filter: Record<string, unknown>) => {
        const query = parser.parse({ filters: filter }, { schema: 'event' });
        const { config } = adapter.execute(query);
        const found = await db.query.events.findMany(config);

        return {
            value: (query.filters.value[0] as Filter).value,
            names: found.sort((a, b) => a.id - b.id).map((record) => record.name),
        };
    };

    it('should declare types the columns accept', () => {
        expect(() => assertSchemaMatchesTable(schema, datamodel, 'events')).not.toThrow();
    });

    it('should bind the Date of a timestamp column', async () => {
        const output = await select({ at: '>=2026-08-23T02:00:00+02:00' });

        expect(output.value).toBeInstanceOf(Date);
        expect(output.names).toEqual(['late']);
        expect((await select({ at: '2026-08-23T10:16:44.000Z' })).names).toEqual(['late']);
    });

    it('should bind the ISO string of a string-mode timestamp column', async () => {
        const output = await select({ stamp: '<2026-08-23T00:00:00Z' });

        expect(output.value).toEqual('2026-08-23T00:00:00.000Z');
        expect(output.names).toEqual(['early']);
    });

    it('should bind the calendar day of a date column', async () => {
        const output = await select({ day: '2026-08-23' });

        expect(output.value).toEqual('2026-08-23');
        expect(output.names).toEqual(['late']);
    });
});
