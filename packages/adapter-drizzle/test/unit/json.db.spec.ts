/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineRelations, getColumns } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import {
    integer,
    json,
    jsonb,
    pgTable,
    text,
} from 'drizzle-orm/pg-core';
import pg from 'pg';
import { ErrorCode, SchemaRegistry, defineSchema } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { Datamodel, DatamodelColumn } from '../../src';
import { DrizzleAdapter, defineMetadata } from '../../src';

const documents = pgTable('json_documents', {
    id: integer('id').primaryKey(),
    name: text('name').notNull(),
    plain: json('plain'),
    binary: jsonb('binary'),
});

const relations = defineRelations({ documents }, () => ({}));

const columns : Record<string, DatamodelColumn> = {};

for (const [key, column] of Object.entries(getColumns(documents))) {
    columns[key] = {
        dataType: column.dataType,
        columnType: column.columnType,
        nullable: !column.notNull,
    };
}

const datamodel : Datamodel = { documents: { columns } };

const enabled = (process.env.DB_TYPE || '').toLowerCase().startsWith('postgres');

const suite = enabled ? describe : describe.skip;

suite('engine: json columns (postgres)', () => {
    const adapter = new DrizzleAdapter({ provider: 'pg', metadata: defineMetadata(datamodel, 'documents') });

    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'document',
        filters: { allowed: ['plain', 'binary'] },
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

        await pool.query('drop table if exists json_documents');
        await pool.query('create table json_documents (id integer primary key, name text not null, plain json, "binary" jsonb)');
        await pool.query('insert into json_documents values (1, \'string\', \'"hello"\', \'"hello"\'), (2, \'number\', \'7\', \'7\')');
    });

    afterAll(async () => {
        if (!pool) {
            return;
        }

        await pool.query('drop table if exists json_documents');
        await pool.end();
    });

    const select = async (filter: Record<string, unknown>) => {
        const query = parser.parse({ filters: filter }, { schema: 'document' });
        const { config } = adapter.execute(query);
        const found = await db.query.documents.findMany(config);

        return found
            .sort((a, b) => a.id - b.id)
            .map((record) => record.name);
    };

    it('should read the column type of a json and a jsonb column', () => {
        expect(columns.plain).toMatchObject({ columnType: 'PgJson' });
        expect(columns.binary).toMatchObject({ columnType: 'PgJsonb' });
    });

    it('should compare a jsonb column', async () => {
        expect(await select({ binary: 'hello' })).toEqual(['string']);
        expect(await select({ binary: '>5' })).toEqual(['number']);
    });

    it('should refuse comparing a json column before the query runs', async () => {
        const refused = expect.objectContaining({
            code: ErrorCode.FEATURE_UNSUPPORTED,
            feature: 'filters:comparison',
            issues: [expect.objectContaining({ path: ['plain'] })],
        });

        for (const filter of [{ plain: 'hello' }, { plain: '!hello' }, { plain: '>5' }, { plain: 'hello,7' }]) {
            await expect(select(filter)).rejects.toEqual(refused);
        }

        // a null check needs no operator of the column type
        expect(await select({ plain: 'null' })).toEqual([]);
        expect(await select({ plain: '!null' })).toEqual(['string', 'number']);
    });
});
