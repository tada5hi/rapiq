/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    ErrorCode,
    Field,
    Fields,
    FilterCompoundOperator,
    Filters,
    Pagination,
    Query,
    Sort,
    Sorts,
    eq,
    gte,
    inArray,
} from '@rapiq/core';
import { DrizzleAdapter } from '../../src';
import { createAdapterOptions } from '../data';
import { createEngine } from '../data/engine';
import { records } from '../data/records';

/**
 * The runners on a bound `db.query.<table>` (rapiq#1067), executed by
 * the real engine. Ages: 18 (id 1), 60 (id 2), 33 (id 3).
 */
describe('src/adapter/module.ts (runners)', () => {
    const engine = createEngine(records);
    const adapter = new DrizzleAdapter(createAdapterOptions({
        provider: 'sqlite',
        query: engine.query.users,
    }));

    const adults = new Filters(FilterCompoundOperator.AND, [gte('age', 30)]);

    it('should return the records the query selects', async () => {
        const rows = await adapter.findMany(new Query({
            fields: new Fields([new Field('id')]),
            filters: adults,
            sorts: new Sorts([new Sort('id')]),
        }));

        expect(rows).toEqual([{ id: 2 }, { id: 3 }]);
    });

    it('should count the matches before pagination', async () => {
        const [rows, total] = await adapter.findManyAndCount(new Query({
            fields: new Fields([new Field('id')]),
            filters: adults,
            sorts: new Sorts([new Sort('id')]),
            pagination: new Pagination(1, 1),
        }));

        expect(rows).toEqual([{ id: 3 }]);
        expect(total).toEqual(2);
    });

    it('should count the baseline where too', async () => {
        const [, total] = await adapter.findManyAndCount(
            new Query({ filters: adults }),
            { base: { where: { id: 3 } } },
        );

        expect(total).toEqual(1);
    });

    it('should count nothing for an impossible filter', async () => {
        const [rows, total] = await adapter.findManyAndCount(new Query({ filters: new Filters(FilterCompoundOperator.AND, [inArray('id', [])]) }));

        expect(rows).toEqual([]);
        expect(total).toEqual(0);
    });

    it('should apply the field conditions', async () => {
        // `email` is visible on the rows where `age` is 60 only
        const rows = await adapter.findMany(new Query({
            fields: new Fields([
                new Field('id'),
                new Field('email', undefined, eq('age', 60)),
            ]),
            sorts: new Sorts([new Sort('id')]),
            pagination: new Pagination(2),
        }));

        expect(rows[0]).not.toHaveProperty('email');
        expect(rows[1]!.email).toEqual('ashton.nel@gmail.com');
    });

    it('should reject typed on an unbound adapter', async () => {
        const unbound = new DrizzleAdapter(createAdapterOptions({ provider: 'sqlite' }));
        const query = new Query({});

        await expect(unbound.findMany(query)).rejects.toThrow(AdapterError);
        await expect(unbound.findManyAndCount(query)).rejects.toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED });
    });
});
