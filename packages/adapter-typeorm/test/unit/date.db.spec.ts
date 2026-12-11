/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    ErrorCode,
    Filter,
    FilterCompoundOperator,
    FilterFieldOperator,
    Filters,
    Query,
    SchemaRegistry,
    defineSchema,
} from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { DataSource } from 'typeorm';
import { TypeormAdapter } from '../../src';
import { User } from '../data/entity/user';
import { createDataSource } from '../data/factory';
import { createUserSeed } from '../data/seeder/user';

const LATE = '2026-08-23T10:16:44.000Z';

/**
 * The UTC wall clock of the seeded instants, i.e. the form a zone-less
 * column stores them in. The fixture writes it as a raw expression
 * rather than through `repository.save()` on purpose: typeorm's pg and
 * mysql drivers hand a bound `Date` to the driver, which serializes it
 * in the HOST's zone, so a `save()`-seeded row would carry local wall
 * clock and the spec would measure that quirk instead of the adapter's
 * contract (a zone-less column means UTC).
 */
const STORED : Record<string, string> = {
    Caleb: '2026-08-20 09:00:00.000',
    Aston: '2026-08-23 10:16:44.000',
};

/**
 * A date-only column carries no clock at all, so it is seeded with the
 * calendar day itself.
 */
const BORN : Record<string, string> = {
    Caleb: '1985-11-02',
    Aston: '1990-05-17',
};

describe('src/adapter/filters (date columns)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = createDataSource();
        await dataSource.initialize();
        await dataSource.synchronize();

        const users = await createUserSeed(dataSource);

        for (const user of users) {
            await dataSource.createQueryBuilder()
                .update(User)
                .set({
                    created_at: () => ':storedAt',
                    birth_date: () => ':bornOn',
                })
                .where('id = :id', { id: user.id })
                .setParameter('storedAt', STORED[user.first_name])
                .setParameter('bornOn', BORN[user.first_name])
                .execute();
        }
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const createQueryBuilder = (condition: Filter) => {
        const repository = dataSource.getRepository(User);
        const queryBuilder = repository.createQueryBuilder('user');

        const adapter = new TypeormAdapter({ queryBuilder });

        adapter.execute(new Query({ filters: new Filters(FilterCompoundOperator.AND, [condition]) }));

        return queryBuilder;
    };

    it('should select the window a wire date range describes', async () => {
        const queryBuilder = createQueryBuilder(new Filter(
            FilterFieldOperator.GREATER_THAN_EQUAL,
            'created_at',
            '2026-08-23T00:00:00.000Z',
        ));

        const data = await queryBuilder.getMany();

        expect(data.length).toEqual(1);
        expect(data[0]!.first_name).toEqual('Aston');
    });

    it('should select the complement window', async () => {
        const queryBuilder = createQueryBuilder(new Filter(
            FilterFieldOperator.LESS_THAN,
            'created_at',
            '2026-08-23T00:00:00.000Z',
        ));

        const data = await queryBuilder.getMany();

        expect(data.length).toEqual(1);
        expect(data[0]!.first_name).toEqual('Caleb');
    });

    it('should match the exact instant the api returned', async () => {
        const queryBuilder = createQueryBuilder(new Filter(
            FilterFieldOperator.EQUAL,
            'created_at',
            LATE,
        ));

        const data = await queryBuilder.getMany();

        expect(data.length).toEqual(1);
        expect(data[0]!.first_name).toEqual('Aston');
    });

    it('should accept a date instance as well as a wire string', async () => {
        const queryBuilder = createQueryBuilder(new Filter(
            FilterFieldOperator.GREATER_THAN_EQUAL,
            'created_at',
            new Date('2026-08-23T00:00:00.000Z'),
        ));

        const data = await queryBuilder.getMany();

        expect(data.length).toEqual(1);
    });

    it('should bind the storage literal rather than a date instance', () => {
        const queryBuilder = createQueryBuilder(new Filter(
            FilterFieldOperator.GREATER_THAN_EQUAL,
            'created_at',
            '2026-08-23T10:16:44.000Z',
        ));

        const [, parameters] = queryBuilder.getQueryAndParameters();

        expect(parameters).toEqual(['2026-08-23 10:16:44.000']);
    });

    it('should bind a calendar date to a date column verbatim', () => {
        // a date-only column carries no clock, so converting the
        // operand to an instant and back through `mixedDateToDateString`
        // (local calendar parts unless the column opts into `utc`)
        // lands on the previous day on a negative-offset host. Pinned
        // to such a zone: on a positive-offset one the round trip
        // happens to land on the right day and the guard would pass
        // either way.
        const timezone = process.env.TZ;

        process.env.TZ = 'America/New_York';

        try {
            const queryBuilder = createQueryBuilder(new Filter(
                FilterFieldOperator.EQUAL,
                'birth_date',
                '1990-05-17',
            ));

            const [, parameters] = queryBuilder.getQueryAndParameters();

            expect(parameters).toEqual(['1990-05-17']);
        } finally {
            if (typeof timezone === 'undefined') {
                delete process.env.TZ;
            } else {
                process.env.TZ = timezone;
            }
        }
    });

    it('should bind a calendar date parsed through a date-format field verbatim', async () => {
        // the declared `date` format must keep a bare calendar date as
        // it is: rewritten to UTC midnight it reaches the date column
        // as an instant, read back in local calendar parts, which is
        // the previous day on a negative-offset host.
        const registry = new SchemaRegistry();

        registry.add(defineSchema<User>({
            name: 'user',
            filters: { allowed: ['birth_date'] },
            types: { birth_date: { type: 'string', format: 'date' } },
        }));

        const timezone = process.env.TZ;

        process.env.TZ = 'America/New_York';

        try {
            const query = new SimpleParser(registry).parse({ filters: { birth_date: '1990-05-17' } }, { schema: 'user' });

            const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');

            new TypeormAdapter({ queryBuilder }).execute(query);

            const [, parameters] = queryBuilder.getQueryAndParameters();

            expect(parameters).toEqual(['1990-05-17']);

            const data = await queryBuilder.getMany();

            expect(data.map((user) => user.first_name)).toEqual(['Aston']);
        } finally {
            if (typeof timezone === 'undefined') {
                delete process.env.TZ;
            } else {
                process.env.TZ = timezone;
            }
        }
    });

    it('should bind the Date a date-typed field casts to', async () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema<User>({
            name: 'user',
            filters: { allowed: ['created_at'] },
            types: { created_at: 'date' },
        }));

        const parser = new SimpleParser(registry);
        const cases : [string, string[]][] = [
            ['>=2026-08-23T02:00:00+02:00', ['Aston']],
            ['<2026-08-23', ['Caleb']],
            [LATE, ['Aston']],
        ];

        for (const [value, expected] of cases) {
            const query = parser.parse({ filters: { created_at: value } }, { schema: 'user' });

            expect((query.filters.value[0] as Filter).value).toBeInstanceOf(Date);

            const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');

            new TypeormAdapter({ queryBuilder }).execute(query);

            const data = await queryBuilder.getMany();

            expect(data.map((user) => user.first_name)).toEqual(expected);
        }
    });

    it('should still refuse an impossible day on a date column', () => {
        expect(() => createQueryBuilder(new Filter(
            FilterFieldOperator.EQUAL,
            'birth_date',
            '1990-02-30',
        ))).toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALUE_INVALID }));
    });

    it('should select by calendar day', async () => {
        const queryBuilder = createQueryBuilder(new Filter(
            FilterFieldOperator.EQUAL,
            'birth_date',
            '1990-05-17',
        ));

        const data = await queryBuilder.getMany();

        expect(data.length).toEqual(1);
        expect(data[0]!.first_name).toEqual('Aston');
    });

    it('should leave a non-date column untouched', () => {
        const queryBuilder = createQueryBuilder(new Filter(
            FilterFieldOperator.EQUAL,
            'address',
            '2026-08-23T10:16:44.000Z',
        ));

        const [, parameters] = queryBuilder.getQueryAndParameters();

        expect(parameters).toEqual(['2026-08-23T10:16:44.000Z']);
    });

    it('should refuse a value which denotes no instant', () => {
        expect(() => createQueryBuilder(new Filter(
            FilterFieldOperator.EQUAL,
            'created_at',
            'yesterday',
        ))).toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALUE_INVALID }));

        expect(() => createQueryBuilder(new Filter(
            FilterFieldOperator.EQUAL,
            'created_at',
            'yesterday',
        ))).toThrowError(AdapterError);
    });
});
