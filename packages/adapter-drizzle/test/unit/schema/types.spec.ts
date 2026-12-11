/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode, SchemaError, defineSchema } from '@rapiq/core';
import { getColumns } from 'drizzle-orm';
import { bigint as mysqlBigint, mysqlTable } from 'drizzle-orm/mysql-core';
import {
    bigint,
    boolean,
    date,
    doublePrecision,
    integer,
    jsonb,
    numeric,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core';
import type { Datamodel, DatamodelColumn } from '../../../src';
import { assertSchemaMatchesTable } from '../../../src';

const datamodel : Datamodel = {
    samples: {
        columns: {
            id: { dataType: 'number', primary: true },
            name: { dataType: 'string' },
            active: 'boolean',
            created_at: { dataType: 'date' },
            payload: { dataType: 'json' },
            lines: { dataType: 'string' },
            big: { dataType: 'bigint' },
            blob: { dataType: 'buffer' },
            tags: { dataType: 'array' },
            point: { dataType: 'custom' },
            note: { nullable: true },
        },
    },
};

describe('src/schema/assert.ts (types)', () => {
    it('should refuse a declared type contradicting the column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { name: 'integer' },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples'))
            .toThrow(SchemaError);
        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples'))
            .toThrowError(expect.objectContaining({
                code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
                mismatches: [{
                    key: 'name',
                    type: { type: 'integer' },
                    column: { type: 'string' },
                }],
            }));
    });

    it('should refuse date declared on a string column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { name: 'date' },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples')).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [{
                key: 'name',
                type: { type: 'date' },
                column: { type: 'string' },
            }],
        }));
    });

    it('should report every contradicting declared type at once', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { name: 'integer', active: 'string' },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples')).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [
                expect.objectContaining({ key: 'name' }),
                expect.objectContaining({ key: 'active' }),
            ],
        }));
    });

    it('should accept json declared for a filters arrays entry on a string column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { lines: 'json' },
            filters: { arrays: ['lines'] },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples')).not.toThrow();

        const unlisted = defineSchema({
            name: 'sample',
            types: { lines: 'json' },
        });

        expect(() => assertSchemaMatchesTable(unlisted, datamodel, 'samples')).toThrow(SchemaError);
    });

    it('should refuse a declared type contradicting a shorthand column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { active: 'string' },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples'))
            .toThrow(SchemaError);
    });

    it('should accept a declared type matching or narrowing the column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: {
                id: 'integer',
                name: { type: 'string', format: 'uuid' },
                active: 'boolean',
                created_at: 'date',
                payload: 'json',
            },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples')).not.toThrow();
    });

    it('should refuse a declared type widening a bigint column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { big: 'string' },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples')).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [{
                key: 'big',
                type: { type: 'string' },
                column: { type: 'bigint' },
            }],
        }));
    });

    it('should accept any declaration on a column without a checked data type', () => {
        const schema = defineSchema({
            name: 'sample',
            types: {
                blob: 'string',
                tags: 'json',
                point: 'number',
                note: 'date',
            },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples')).not.toThrow();
    });

    describe('drizzle 1.0 data types', () => {
        // the columns of a real drizzle table, whose `dataType` spells
        // '<type> <constraint>' ('number int32', 'string uuid', ...).
        const table = pgTable('records', {
            id: uuid('id').primaryKey(),
            count: integer('count'),
            big: bigint('big', { mode: 'number' }),
            huge: bigint('huge', { mode: 'bigint' }),
            ratio: doublePrecision('ratio'),
            created_at: timestamp('created_at'),
            updated_at: timestamp('updated_at', { mode: 'string' }),
            born_on: date('born_on'),
            payload: jsonb('payload'),
            active: boolean('active'),
            name: text('name'),
            status: text('status', { enum: ['active', 'inactive'] }),
            amount: numeric('amount'),
        });

        const columns : Record<string, DatamodelColumn> = {};

        for (const [key, column] of Object.entries(getColumns(table))) {
            columns[key] = { dataType: column.dataType };
        }

        const real : Datamodel = { records: { columns } };

        it('should read the data types of a real table', () => {
            expect(columns.id).toEqual({ dataType: 'string uuid' });
            expect(columns.count).toEqual({ dataType: 'number int32' });
            expect(columns.huge).toEqual({ dataType: 'bigint int64' });
        });

        it('should not check a declared type on an unsigned 64-bit column', () => {
            const unsigned = mysqlTable('counters', { total: mysqlBigint('total', { mode: 'bigint', unsigned: true }) });
            const { total } = getColumns(unsigned);

            expect(total.dataType).toEqual('bigint uint64');

            const model : Datamodel = { counters: { columns: { total: { dataType: total.dataType } } } };

            expect(() => assertSchemaMatchesTable(defineSchema({ name: 'counter', types: { total: 'string' } }), model, 'counters'))
                .not.toThrow();
            expect(() => assertSchemaMatchesTable(defineSchema({ name: 'record', types: { huge: 'string' } }), real, 'records'))
                .toThrow(SchemaError);
        });

        it('should accept the declarations matching the columns', () => {
            const schema = defineSchema({
                name: 'record',
                types: {
                    id: { type: 'string', format: 'uuid' },
                    count: 'integer',
                    big: 'integer',
                    huge: 'bigint',
                    ratio: 'number',
                    created_at: 'date',
                    updated_at: 'date',
                    born_on: { type: 'string', format: 'date' },
                    payload: 'json',
                    active: 'boolean',
                    name: 'string',
                    status: { type: 'string', enum: ['active', 'inactive'] },
                    amount: 'number',
                },
            });

            expect(() => assertSchemaMatchesTable(schema, real, 'records')).not.toThrow();
        });

        it('should derive a date-time format for a string-mode timestamp and a date format for a string-mode date', () => {
            const schema = defineSchema({
                name: 'record',
                types: {
                    created_at: { type: 'string', format: 'date-time' },
                    updated_at: { type: 'string', format: 'date-time' },
                    born_on: 'date',
                },
            });

            expect(() => assertSchemaMatchesTable(schema, real, 'records')).toThrowError(expect.objectContaining({
                code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
                mismatches: [{
                    key: 'born_on',
                    type: { type: 'date' },
                    column: { type: 'string', format: 'date' },
                }],
            }));
        });

        it.each([
            ['id', 'integer'],
            ['count', 'string'],
            ['ratio', 'boolean'],
            ['created_at', 'string'],
            ['born_on', 'number'],
            ['payload', 'string'],
            ['active', 'string'],
            ['name', 'integer'],
        ] as const)('should refuse %s declared %s', (key, type) => {
            const schema = defineSchema({
                name: 'record',
                types: { [key]: type },
            });

            expect(() => assertSchemaMatchesTable(schema, real, 'records')).toThrow(SchemaError);
        });
    });
});
