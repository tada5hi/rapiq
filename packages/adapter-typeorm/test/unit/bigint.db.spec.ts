/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaRegistry } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { DataSource } from 'typeorm';
import { TypeormAdapter, defineSchemaWithEntity } from '../../src';
import { Ledger } from '../data/entity/ledger';
import { createDataSource, createDataSourceOptions } from '../data/factory';

/**
 * Two values one apart past 2^53: a JS number cannot tell them apart,
 * a `BigInt` operand must.
 */
const ROWS : [string, string][] = [
    ['nine', '9'],
    ['ten', '10'],
    ['lower', '9007199254740992'],
    ['upper', '9007199254740993'],
    ['max', '9223372036854775807'],
];

describe('src/adapter/filters (bigint columns)', () => {
    let dataSource : DataSource;
    let parser : SimpleParser;

    beforeAll(async () => {
        dataSource = createDataSource({ ...createDataSourceOptions(), entities: [Ledger] } as never);
        await dataSource.initialize();
        await dataSource.synchronize();

        const repository = dataSource.getRepository(Ledger);

        for (const [name, seq] of ROWS) {
            await repository.insert({ name, seq });
        }

        const registry = new SchemaRegistry();

        registry.add(defineSchemaWithEntity<Ledger>(Ledger, dataSource, {
            name: 'ledger',
            types: 'inherit',
            filters: { allowed: ['seq'] },
        }));

        parser = new SimpleParser(registry);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const select = async (filter: Record<string, unknown>) => {
        const query = parser.parse({ filters: filter }, { schema: 'ledger' });
        const queryBuilder = dataSource.getRepository(Ledger).createQueryBuilder('ledger');

        new TypeormAdapter({ queryBuilder }).execute(query);

        const rows = await queryBuilder.orderBy('ledger.id', 'ASC').getMany();

        return rows.map((row) => row.name);
    };

    it('should derive the bigint type and cast the operand to a BigInt', () => {
        const query = parser.parse({ filters: { seq: '9007199254740993' } }, { schema: 'ledger' });

        expect(query.filters.value[0]).toMatchObject({ value: 9007199254740993n });
    });

    it('should match the one row a value past 2^53 names', async () => {
        expect(await select({ seq: '9007199254740993' })).toEqual(['upper']);
        expect(await select({ seq: '9007199254740992' })).toEqual(['lower']);
        expect(await select({ seq: '9223372036854775807' })).toEqual(['max']);
    });

    it('should order numerically, not as text', async () => {
        expect(await select({ seq: '>9' })).toEqual(['ten', 'lower', 'upper', 'max']);
        expect(await select({ seq: '>9007199254740992' })).toEqual(['upper', 'max']);
    });

    it('should match list membership exactly', async () => {
        expect(await select({ seq: '10,9007199254740993' })).toEqual(['ten', 'upper']);
        expect(await select({ seq: '!9007199254740993' })).toEqual(['nine', 'ten', 'lower', 'max']);
    });
});
