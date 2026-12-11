/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaRegistry } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import { EntitySchema } from 'typeorm';
import type { DataSource } from 'typeorm';
import { TypeormAdapter, defineSchemaWithEntity } from '../../src';
import { createDataSource, createDataSourceOptions } from '../data/factory';

type Reading = {
    id: number,
    name: string,
    at: Date,
    zoned: Date,
};

/**
 * A zone-less and a zone-aware column storing microseconds: pg's
 * `timestamp(6)` and `timestamptz(6)`, mysql's `datetime(6)` (which
 * has no zone-aware type), sqlite's text `datetime`.
 */
function resolveColumnTypes() {
    switch (process.env.DB_TYPE) {
        case 'postgres':
            return { at: 'timestamp', zoned: 'timestamptz' } as const;
        case 'mysql':
            return { at: 'datetime', zoned: 'datetime' } as const;
        default:
            return { at: 'datetime', zoned: 'datetime' } as const;
    }
}

const types = resolveColumnTypes();

const ReadingEntity = new EntitySchema<Reading>({
    name: 'precision_reading',
    columns: {
        id: {
            type: 'int',
            primary: true,
            generated: true,
        },
        name: { type: 'varchar', length: 32 },
        at: { type: types.at, precision: 6 },
        zoned: { type: types.zoned, precision: 6 },
    },
});

/**
 * The UTC wall clock each row stores, written as a raw parameter so
 * the driver cannot drop the microseconds through a `Date`.
 */
const ROWS : [string, string][] = [
    ['micro', '2024-01-02 03:04:05.123456'],
    ['milli', '2024-01-02 03:04:05.123'],
];

describe('src/adapter/filters (timestamp precision)', () => {
    let dataSource : DataSource;
    let parser : SimpleParser;

    beforeAll(async () => {
        dataSource = createDataSource({ ...createDataSourceOptions(), entities: [ReadingEntity] } as never);
        await dataSource.initialize();
        await dataSource.synchronize();

        for (const [name, stored] of ROWS) {
            // a zone-aware column reads the zone-less text in the
            // session zone: spell the instant with its offset there.
            const zoned = process.env.DB_TYPE === 'postgres' ? `${stored}+00` : stored;

            await dataSource.createQueryBuilder()
                .insert()
                .into(ReadingEntity)
                .values({
                    name,
                    at: () => ':at',
                    zoned: () => ':zoned',
                })
                .setParameter('at', stored)
                .setParameter('zoned', zoned)
                .execute();
        }

        const registry = new SchemaRegistry();

        registry.add(defineSchemaWithEntity<Reading>(ReadingEntity, dataSource, {
            name: 'typed',
            types: {
                at: { type: 'string', format: 'date-time' },
                zoned: { type: 'string', format: 'date-time' },
            },
            filters: { allowed: ['at', 'zoned'] },
        }));
        registry.add(defineSchemaWithEntity<Reading>(ReadingEntity, dataSource, {
            name: 'untyped',
            filters: { allowed: ['at', 'zoned'] },
        }));

        parser = new SimpleParser(registry);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const select = async (schema: string, filters: Record<string, unknown>) => {
        const query = parser.parse({ filters }, { schema });
        const queryBuilder = dataSource.getRepository(ReadingEntity).createQueryBuilder('reading');

        new TypeormAdapter({ queryBuilder }).execute(query);

        const rows = await queryBuilder.orderBy('reading.id', 'ASC').getMany();

        return rows.map((row) => row.name);
    };

    describe.each(['typed', 'untyped'])('%s', (schema) => {
        it.each(['at', 'zoned'])('should keep the digits past milliseconds of an operand on %s', async (column) => {
            expect(await select(schema, { [column]: '2024-01-02T03:04:05.123456Z' })).toEqual(['micro']);
            expect(await select(schema, { [column]: '2024-01-02T05:04:05.123456+02:00' })).toEqual(['micro']);
            expect(await select(schema, { [column]: '2024-01-02T03:04:05.123Z' })).toEqual(['milli']);
            expect(await select(schema, { [column]: '2024-01-02T03:04:05.123000Z' })).toEqual(['milli']);
            expect(await select(schema, { [column]: '>2024-01-02T03:04:05.123Z' })).toEqual(['micro']);
            expect(await select(schema, { [column]: '<2024-01-02T03:04:05.1234Z' })).toEqual(['milli']);
        });
    });
});
