/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Filter,
    FilterCompoundOperator,
    FilterFieldOperator,
    Filters,
    Query,
    SchemaRegistry,
} from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import { EntitySchema } from 'typeorm';
import type { DataSource } from 'typeorm';
import { TypeormAdapter, defineSchemaWithEntity } from '../../src';
import { createDataSource, createDataSourceOptions } from '../data/factory';

type Document = {
    id: number,
    name: string,
    // a document of any shape; typed as its scalar case for the keys
    data: string,
    text: string,
    plain: string,
};

/**
 * `data` is the dialect's native json column (sqlite has none and
 * stores `simple-json` text), `text` the JSON text of `simple-json`,
 * `plain` postgres' `json` column (no equality, unlike `jsonb`).
 */
function resolveJsonType() {
    switch (process.env.DB_TYPE) {
        case 'postgres':
            return 'jsonb' as const;
        case 'mysql':
            return 'json' as const;
        default:
            return 'simple-json' as const;
    }
}

const DocumentEntity = new EntitySchema<Document>({
    name: 'json_document',
    columns: {
        id: {
            type: 'int',
            primary: true,
            generated: true,
        },
        name: { type: 'varchar', length: 32 },
        data: { type: resolveJsonType(), nullable: true },
        text: { type: 'simple-json', nullable: true },
        plain: { type: process.env.DB_TYPE === 'postgres' ? 'json' : resolveJsonType(), nullable: true },
    },
});

const ROWS : [string, unknown][] = [
    ['string', 'hello'],
    ['number', 7],
    ['digits', '7'],
    ['boolean', true],
    ['object', { a: 1 }],
];

describe('src/adapter/filters (json columns)', () => {
    let dataSource : DataSource;
    let parser : SimpleParser;

    beforeAll(async () => {
        dataSource = createDataSource({ ...createDataSourceOptions(), entities: [DocumentEntity] } as never);
        await dataSource.initialize();
        await dataSource.synchronize();

        const repository = dataSource.getRepository(DocumentEntity);

        for (const [name, value] of ROWS) {
            await repository.save({
                name,
                data: value as string,
                text: value as string,
                plain: value as string,
            });
        }

        const registry = new SchemaRegistry();

        registry.add(defineSchemaWithEntity<Document>(DocumentEntity, dataSource, {
            name: 'typed',
            types: 'inherit',
            filters: { allowed: ['data', 'text', 'plain'] },
        }));
        registry.add(defineSchemaWithEntity<Document>(DocumentEntity, dataSource, {
            name: 'untyped',
            filters: { allowed: ['data', 'text', 'plain'] },
        }));

        parser = new SimpleParser(registry);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const run = async (query: Query) => {
        const queryBuilder = dataSource.getRepository(DocumentEntity).createQueryBuilder('document');

        new TypeormAdapter({ queryBuilder }).execute(query);

        const rows = await queryBuilder.orderBy('document.id', 'ASC').getMany();

        return rows.map((row) => row.name);
    };

    const select = (schema: string, filters: Record<string, unknown>) => run(parser.parse({ filters }, { schema }));

    describe.each(['data', 'text'])('%s', (column) => {
        it('should match a typed operand as the JSON it is written as', async () => {
            expect(await select('typed', { [column]: 'hello' })).toEqual(['string']);
            expect(await select('typed', { [column]: '"hello"' })).toEqual(['string']);
            expect(await select('typed', { [column]: '7' })).toEqual(['number']);
            expect(await select('typed', { [column]: '"7"' })).toEqual(['digits']);
            expect(await select('typed', { [column]: 'true' })).toEqual(['boolean']);
            expect(await select('typed', { [column]: 'hello,7' })).toEqual(['string', 'number']);
        });

        it('should match an untyped operand as the JSON of its value', async () => {
            expect(await select('untyped', { [column]: 'hello' })).toEqual(['string']);
            // the text of a JSON string is no document's value
            expect(await select('untyped', { [column]: '"hello"' })).toEqual([]);
            expect(await select('untyped', { [column]: '7' })).toEqual(['number']);
            expect(await select('untyped', { [column]: 7n })).toEqual(['number']);
            expect(await select('untyped', { [column]: 'true' })).toEqual(['boolean']);
            expect(await select('untyped', { [column]: 'hello,7' })).toEqual(['string', 'number']);
            expect(await select('untyped', { [column]: '!hello' })).toEqual(['number', 'digits', 'boolean', 'object']);
        });
    });

    it.runIf(process.env.DB_TYPE === 'postgres')('should refuse comparing a postgres json column before the query runs', async () => {
        const refused = expect.objectContaining({
            code: ErrorCode.FEATURE_UNSUPPORTED,
            feature: 'filters:comparison',
            issues: [expect.objectContaining({ path: ['plain'] })],
        });

        for (const filters of [{ plain: 'hello' }, { plain: '!hello' }, { plain: 'hello,7' }, { plain: '!hello,7' }]) {
            for (const schema of ['typed', 'untyped']) {
                await expect(select(schema, filters)).rejects.toEqual(refused);
            }
        }

        // the json type refuses ordering at parse time already
        await expect(select('untyped', { plain: '>5' })).rejects.toEqual(refused);

        // a null check needs no operator of the column type
        expect(await select('typed', { plain: 'null' })).toEqual([]);
        expect(await select('typed', { plain: '!null' })).toEqual(['string', 'number', 'digits', 'boolean', 'object']);
    });

    it('should refuse an operand JSON cannot write as an invalid value', async () => {
        const cyclic : Record<string, unknown> = {};

        cyclic.self = cyclic;

        for (const value of [NaN, Infinity, cyclic]) {
            const query = new Query({
                filters: new Filters(FilterCompoundOperator.AND, [
                    new Filter(FilterFieldOperator.EQUAL, 'text', value),
                ]),
            });

            await expect(run(query)).rejects.toMatchObject({ code: ErrorCode.KEY_VALUE_INVALID });
        }
    });
});

type Snapshot = {
    id: number,
    name: string,
    entries: Record<string, any>[],
};

const SnapshotEntity = new EntitySchema<Snapshot>({
    name: 'json_snapshot',
    columns: {
        id: {
            type: 'int',
            primary: true,
            generated: true,
        },
        name: { type: 'varchar', length: 32 },
        entries: {
            type: 'jsonb',
            array: true,
            nullable: true,
        },
    },
});

describe.runIf(process.env.DB_TYPE === 'postgres')('src/adapter/filters (jsonb[] columns)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = createDataSource({ ...createDataSourceOptions(), entities: [SnapshotEntity] } as never);
        await dataSource.initialize();
        await dataSource.synchronize();

        await dataSource.query(
            'insert into json_snapshot (name, entries) values ' +
            '(\'one\', array[\'{"a":1}\'::jsonb]), (\'two\', array[\'{"a":2}\'::jsonb, \'7\'::jsonb])',
        );
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const run = async (filter: Filter) => {
        const queryBuilder = dataSource.getRepository(SnapshotEntity).createQueryBuilder('snapshot');

        new TypeormAdapter({ queryBuilder })
            .execute(new Query({ filters: new Filters(FilterCompoundOperator.AND, [filter]) }));

        const rows = await queryBuilder.orderBy('snapshot.id', 'ASC').getMany();

        return rows.map((row) => row.name);
    };

    it('should bind an array of documents as an array, not as JSON text', async () => {
        expect(await run(new Filter(FilterFieldOperator.EQUAL, 'entries', [{ a: 1 }]))).toEqual(['one']);
        expect(await run(new Filter(FilterFieldOperator.NOT_EQUAL, 'entries', [{ a: 1 }]))).toEqual(['two']);
        expect(await run(new Filter(FilterFieldOperator.IN, 'entries', [[{ a: 2 }, 7]]))).toEqual(['two']);
    });
});
