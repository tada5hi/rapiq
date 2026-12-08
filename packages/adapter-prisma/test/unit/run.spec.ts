/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Field,
    Fields,
    FilterCompoundOperator,
    Filters,
    Pagination,
    Query,
    Sort,
    SortDirection,
    Sorts,
    gte,
} from '@rapiq/core';
import { PrismaAdapter, defineMetadata, mergeArgs } from '../../src';
import { datamodel } from '../data/datamodel';

/**
 * A recording delegate: answers like a prisma model and captures the
 * argument objects it was called with.
 */
function createRecordingClient(rows: Record<string, any>[] = [{ id: 1 }]) {
    const models : Record<string, any> = {};

    for (const model of datamodel.models) {
        models[model.name] = { fields: model.fields };
    }

    const calls : { findMany: any[], count: any[] } = { findMany: [], count: [] };

    const client : Record<string, any> = {
        _runtimeDataModel: { models },
        _activeProvider: 'postgresql',
    };

    client.user = {
        $name: 'User',
        $parent: client,
        fields: { id: { modelName: 'User', name: 'id' } },
        findMany: (args: any) => {
            calls.findMany.push(args);

            return Promise.resolve(rows);
        },
        count: (args: any) => {
            calls.count.push(args);

            return Promise.resolve(7);
        },
    };

    return { client, calls };
}

const query = new Query({
    filters: new Filters(FilterCompoundOperator.AND, [gte('age', 18)]),
    sorts: new Sorts([new Sort('age', SortDirection.DESC)]),
    pagination: new Pagination(10, 20),
});

describe('src/adapter/module.ts (runners)', () => {
    it('should run findMany with the serialized arguments', async () => {
        const { client, calls } = createRecordingClient();

        const rows = await new PrismaAdapter({ model: client.user }).findMany(query);

        expect(rows).toEqual([{ id: 1 }]);
        expect(calls.findMany).toEqual([{
            where: { age: { gte: 18 } },
            orderBy: [{ age: 'desc' }],
            take: 10,
            skip: 20,
        }]);
    });

    it('should count without pagination or selection', async () => {
        const { client, calls } = createRecordingClient();

        const total = await new PrismaAdapter({ model: client.user }).count(query);

        expect(total).toEqual(7);
        expect(calls.count).toEqual([{ where: { age: { gte: 18 } } }]);
    });

    it('should conjoin a baseline where into every runner', async () => {
        const { client, calls } = createRecordingClient();
        const adapter = new PrismaAdapter({ model: client.user });

        await adapter.findMany(query, { base: { where: { realm_id: 1 } } });
        await adapter.count(query, { base: { where: { realm_id: 1 } } });

        expect(calls.findMany[0].where).toEqual({ AND: [{ realm_id: 1 }, { age: { gte: 18 } }] });
        expect(calls.count[0].where).toEqual({ AND: [{ realm_id: 1 }, { age: { gte: 18 } }] });
    });

    it('should resolve the delegate from a client and a model name', async () => {
        const { client, calls } = createRecordingClient();

        await new PrismaAdapter({ client, model: 'User' }).findMany(query);

        expect(calls.findMany).toHaveLength(1);
    });

    it('should reject typed on an unbound adapter', async () => {
        const adapter = new PrismaAdapter({
            provider: 'postgresql',
            metadata: defineMetadata(datamodel, 'User'),
        });

        // rejections, never synchronous throws: every runner returns a
        // promise, so a .catch() must observe the failure.
        await expect(adapter.findMany(query)).rejects.toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED });
        await expect(adapter.findManyAndCount(query)).rejects.toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED });
        await expect(adapter.count(query)).rejects.toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED });
    });

    it('should run findManyAndCount with one serialization', async () => {
        const { client, calls } = createRecordingClient();

        const [rows, total] = await new PrismaAdapter({ model: client.user }).findManyAndCount(query);

        expect(rows).toEqual([{ id: 1 }]);
        expect(total).toEqual(7);
        expect(calls.findMany[0].take).toEqual(10);
        expect(calls.count).toEqual([{ where: { age: { gte: 18 } } }]);
    });

    // `email` is visible on the rows where `age` is at least 18 only
    const conditioned = new Query({
        fields: new Fields([
            new Field('id'),
            new Field('email', undefined, gte('age', 18)),
        ]),
    });

    it('should apply the field conditions to the fetched rows', async () => {
        const { client } = createRecordingClient([
            {
                id: 1, 
                age: 17, 
                email: 'minor@example.com', 
            },
            {
                id: 2, 
                age: 18, 
                email: 'adult@example.com', 
            },
        ]);

        const rows = await new PrismaAdapter({ model: client.user }).findMany(conditioned);

        // `age` was selected only for the condition
        expect(rows).toEqual([{ id: 1 }, { id: 2, email: 'adult@example.com' }]);
    });

    it('should keep a requested column a condition reads', async () => {
        const { client } = createRecordingClient([{ age: 17, email: 'minor@example.com' }]);

        const rows = await new PrismaAdapter({ model: client.user }).findMany(new Query({
            fields: new Fields([
                new Field('age'),
                new Field('email', undefined, gte('age', 18)),
            ]),
        }));

        expect(rows).toEqual([{ age: 17 }]);
    });

    it('should fetch an internal field and remove it from the rows', async () => {
        // #1105: a required column the fields policy keeps from the client
        const { client, calls } = createRecordingClient([{ id: 1, age: 17 }]);

        const rows = await new PrismaAdapter({ model: client.user }).findMany(new Query({
            fields: new Fields([
                new Field('id'),
                new Field('age', undefined, undefined, undefined, true),
            ]),
        }));

        expect(calls.findMany[0].select).toEqual({ id: true, age: true });
        expect(rows).toEqual([{ id: 1 }]);
    });

    it('should finish a fetch of its own with complete() in place, as findMany does', async () => {
        const rows = [{
            id: 1,
            age: 17,
            email: 'minor@example.com',
        }, {
            id: 2,
            age: 18,
            email: 'adult@example.com',
        }];
        const { client } = createRecordingClient(rows);
        const adapter = new PrismaAdapter({ model: client.user });
        const output = adapter.execute(new Query({
            fields: new Fields([
                new Field('id'),
                new Field('email', undefined, gte('age', 18)),
            ]),
        }));
        const [first] = rows;

        await output.complete(rows);

        // `age` was selected only for the condition
        expect(rows[0]).toBe(first);
        expect(rows).toEqual([{ id: 1 }, { id: 2, email: 'adult@example.com' }]);

        // a second complete() of the finished rows changes nothing
        await output.complete(rows);

        expect(rows).toEqual([{ id: 1 }, { id: 2, email: 'adult@example.com' }]);
    });

    it('should apply the field conditions to the counted rows', async () => {
        const { client } = createRecordingClient([{
            id: 1, 
            age: 17, 
            email: 'minor@example.com', 
        }]);

        const [rows] = await new PrismaAdapter({ model: client.user }).findManyAndCount(conditioned);

        expect(rows).toEqual([{ id: 1 }]);
    });

    it('should reject typed for a model object that cannot run', async () => {
        const { client } = createRecordingClient();

        // metadata and provider resolve through the backref, but an
        // object without findMany is not a runnable binding.
        const model = {
            $name: 'User',
            $parent: client,
            fields: { id: { modelName: 'User', name: 'id' } },
        };
        const adapter = new PrismaAdapter({ model });

        expect(adapter.execute(query).args.where).toBeDefined();
        await expect(adapter.findMany(query)).rejects.toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED });
    });
});

describe('src/adapter/merge.ts', () => {
    it('should conjoin where conditions', () => {
        expect(mergeArgs(
            { where: { realm_id: 1 } },
            { where: { age: { gte: 18 } } },
        )).toEqual({ where: { AND: [{ realm_id: 1 }, { age: { gte: 18 } }] } });
    });

    it('should keep a one-sided where as it is', () => {
        expect(mergeArgs({ where: { realm_id: 1 } }, {})).toEqual({ where: { realm_id: 1 } });
        expect(mergeArgs({}, { where: { realm_id: 1 } })).toEqual({ where: { realm_id: 1 } });
    });

    it('should replace the selection with an overriding select', () => {
        expect(mergeArgs(
            { include: { realm: true } },
            { select: { id: true } },
        )).toEqual({ select: { id: true } });
    });

    it('should join an overriding include into a baseline select', () => {
        // widening a caller-owned projection would expose columns the
        // application chose to withhold.
        expect(mergeArgs(
            { select: { id: true, first_name: true } },
            { include: { realm: true } },
        )).toEqual({
            select: {
                id: true,
                first_name: true,
                realm: true,
            },
        });
    });

    it('should set an include when no baseline select restricts', () => {
        expect(mergeArgs({}, { include: { realm: true } })).toEqual({ include: { realm: true } });
    });

    it('should let pagination and order overrides win', () => {
        expect(mergeArgs(
            { take: 5, orderBy: [{ id: 'asc' }] },
            {
                take: 10,
                skip: 2,
                orderBy: [{ age: 'desc' }],
            },
        )).toEqual({
            take: 10,
            skip: 2,
            orderBy: [{ age: 'desc' }],
        });
    });

    it('should pass unknown keys through', () => {
        expect(mergeArgs(
            { cursor: { id: 5 }, distinct: ['email'] } as any,
            { where: { age: { gte: 18 } } },
        )).toEqual({
            cursor: { id: 5 },
            distinct: ['email'],
            where: { age: { gte: 18 } },
        });
    });
});
