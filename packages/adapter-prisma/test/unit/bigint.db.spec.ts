/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaRegistry } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import { PrismaAdapter, defineMetadata, defineSchemaWithModel } from '../../src';
import type { TestDatabase } from '../data/client';
import { createDatabase } from '../data/client';
import { ledgerDatamodel } from '../data/datamodel';

/**
 * Two values one apart past 2^53: a JS number cannot tell them apart,
 * and prisma refuses anything but a `BigInt` for a `BigInt` field.
 */
const ROWS : [number, string, bigint][] = [
    [1, 'nine', 9n],
    [2, 'ten', 10n],
    [3, 'lower', 9007199254740992n],
    [4, 'upper', 9007199254740993n],
    [5, 'max', 9223372036854775807n],
];

describe('bigint field type (prisma engine)', () => {
    let database : TestDatabase;
    let adapter : PrismaAdapter;
    let parser : SimpleParser;

    beforeAll(async () => {
        database = await createDatabase([]);

        await database.client.ledger.createMany({
            data: ROWS.map(([id, name, seq]) => ({
                id, 
                name, 
                seq, 
            })), 
        });

        const registry = new SchemaRegistry();

        registry.add(defineSchemaWithModel(ledgerDatamodel, 'Ledger', {
            name: 'ledger',
            types: 'inherit',
            filters: { allowed: ['seq'] },
        }));

        parser = new SimpleParser(registry);
        adapter = new PrismaAdapter({
            provider: database.provider,
            metadata: defineMetadata(ledgerDatamodel, 'Ledger'),
        });
    }, 120_000);

    afterAll(async () => {
        await database.destroy();
    });

    const select = async (filter: Record<string, unknown>) => {
        const query = parser.parse({ filters: filter }, { schema: 'ledger' });
        const rows : { name: string }[] = await database.client.ledger.findMany({
            where: adapter.execute(query).args.where,
            orderBy: { id: 'asc' },
            select: { name: true },
        });

        return rows.map((row) => row.name);
    };

    it('should derive the bigint type and cast the operand to a BigInt', () => {
        const query = parser.parse({ filters: { seq: '9007199254740993' } }, { schema: 'ledger' });

        expect(adapter.execute(query).args.where).toEqual({ seq: { equals: 9007199254740993n } });
    });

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
