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
    Relation,
    Relations,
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
        model: engine.query.users,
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

        // `age` was selected only for the condition
        expect(rows).toEqual([{ id: 1 }, { id: 2, email: 'ashton.nel@gmail.com' }]);
    });

    it('should fetch an internal field and remove it from the result', async () => {
        // #1105: a required column the fields policy keeps from the client
        const query = new Query({
            fields: new Fields([
                new Field('id'),
                new Field('email', undefined, eq('age', 60)),
                new Field('age', undefined, undefined, undefined, true),
            ]),
            sorts: new Sorts([new Sort('id')]),
            pagination: new Pagination(2),
        });

        expect(adapter.execute(query).config.columns).toMatchObject({
            id: true, 
            email: true, 
            age: true, 
        });
        expect(await adapter.findMany(query)).toEqual([{ id: 1 }, { id: 2, email: 'ashton.nel@gmail.com' }]);
    });

    it('should finish a fetch of its own with complete() in place, as findMany does', async () => {
        const query = new Query({
            fields: new Fields([
                new Field('id'),
                new Field('email', undefined, eq('age', 60)),
                new Field('age', undefined, undefined, undefined, true),
            ]),
            sorts: new Sorts([new Sort('id')]),
            pagination: new Pagination(2),
        });
        const output = adapter.execute(query);
        const records = await engine.query.users.findMany(output.config);
        const [first] = records;

        // a check of its own sees the internal column
        expect(records.map((record) => record.age)).toEqual([18, 60]);

        await output.complete(records);

        expect(records[0]).toBe(first);
        expect(records).toEqual(await adapter.findMany(query));
    });

    it('should read a related record two rows reach as two objects', async () => {
        // realm 1 hangs off the items of Caleb and of Frodo
        const query = new Query({
            fields: new Fields([
                new Field('id'),
                new Field('items.id'),
                new Field('items.realm.id'),
                new Field('items.realm.name', undefined, undefined, undefined, true),
            ]),
            relations: new Relations([new Relation('items'), new Relation('items.realm')]),
            sorts: new Sorts([new Sort('id')]),
        });
        const output = adapter.execute(query);
        const records = await engine.query.users.findMany(output.config);
        const caleb = records.find((record) => record.id === 1)!;
        const frodo = records.find((record) => record.id === 3)!;
        const realmOf = (record: Record<string, any>, id: number) => record.items.find((item: Record<string, any>) => item.id === id).realm;

        expect(realmOf(caleb, 1)).not.toBe(realmOf(frodo, 2));

        await output.complete(records);

        expect(realmOf(caleb, 1)).toEqual({ id: 1 });
        expect(realmOf(frodo, 2)).toEqual({ id: 1 });
    });

    it('should keep a requested column a condition reads', async () => {
        const rows = await adapter.findMany(new Query({
            fields: new Fields([new Field('age'), new Field('email', undefined, eq('age', 60))]),
            sorts: new Sorts([new Sort('id')]),
            pagination: new Pagination(1),
        }));

        expect(rows).toEqual([{ age: 18 }]);
    });

    it('should remove a relation selected only for a condition', async () => {
        const rows = await adapter.findMany(new Query({
            fields: new Fields([new Field('id'), new Field('email', undefined, eq('realm.name', 'master'))]),
            sorts: new Sorts([new Sort('id')]),
            pagination: new Pagination(2),
        }));

        expect(rows).toEqual([{ id: 1, email: 'caleb.barrows@gmail.com' }, { id: 2 }]);
    });

    it('should remove an operand column of an included relation', async () => {
        const rows = await adapter.findMany(new Query({
            fields: new Fields([
                new Field('id'),
                new Field('realm.id'),
                new Field('email', undefined, eq('realm.name', 'master')),
            ]),
            relations: new Relations([new Relation('realm')]),
            sorts: new Sorts([new Sort('id')]),
            pagination: new Pagination(1),
        }));

        expect(rows).toEqual([{
            id: 1, 
            email: 'caleb.barrows@gmail.com', 
            realm: { id: 1 }, 
        }]);
    });

    it('should keep the baseline selection of a relation a condition reads (#1069)', async () => {
        const query = new Query({
            fields: new Fields([new Field('id'), new Field('email', undefined, eq('realm.name', 'master'))]),
            sorts: new Sorts([new Sort('id')]),
            pagination: new Pagination(1),
        });

        const whole = await adapter.findMany(query, { base: { with: { realm: true } } });

        expect(whole).toEqual([{
            id: 1,
            email: 'caleb.barrows@gmail.com',
            realm: {
                id: 1, 
                name: 'master', 
                description: null, 
            },
        }]);

        // `name` was selected only for the condition
        const narrowed = await adapter.findMany(query, { base: { with: { realm: { columns: { id: true } } } } });

        expect(narrowed).toEqual([{
            id: 1, 
            email: 'caleb.barrows@gmail.com', 
            realm: { id: 1 }, 
        }]);
    });

    it('should reject typed on an unbound adapter', async () => {
        const unbound = new DrizzleAdapter(createAdapterOptions({ provider: 'sqlite' }));
        const query = new Query({});

        await expect(unbound.findMany(query)).rejects.toThrow(AdapterError);
        await expect(unbound.findManyAndCount(query)).rejects.toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED });
    });
});
