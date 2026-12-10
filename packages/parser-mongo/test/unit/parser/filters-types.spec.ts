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
    ParseError,
    SchemaRegistry,
    defineSchema,
} from '@rapiq/core';
import type { ObjectLiteral, Query } from '@rapiq/core';
import { flattenIssueItems } from '@ebec/core';
import { MongoParser } from '../../../src';

const UUID = '3f2a5c1e-8b7d-4e2f-9a1b-0c3d5e7f9a2b';

function buildRegistry(throwOnFailure?: boolean) {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'run',
        throwOnFailure,
        types: {
            agent: 'string',
            realmId: 'uuid',
            age: 'integer',
            seq: 'bigint',
            active: 'boolean',
            startedAt: 'date',
            payload: 'json',
        },
        filters: { allowed: ['agent', 'realmId', 'age', 'seq', 'active', 'startedAt', 'attempts', 'payload'] },
    }));

    return registry;
}

type Parse = (parser: MongoParser, filters: Record<string, unknown>) => Promise<Query>;

const runs : [string, Parse][] = [
    ['parse', async (parser, filters) => parser.parse({ filters }, { schema: 'run' })],
    ['parseAsync', (parser, filters) => parser.parseAsync({ filters }, { schema: 'run' })],
];

async function expectRejected(promise: Promise<unknown>, code: string) {
    let error : ParseError | undefined;

    try {
        await promise;
    } catch (e) {
        error = e as ParseError;
    }

    expect(error).toBeInstanceOf(ParseError);
    expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
    expect(flattenIssueItems([...(error?.issues ?? [])])).toContainEqual(
        expect.objectContaining({ code }),
    );
}

describe.each(runs)('src/parameter/filters (types, %s)', (_, parse) => {
    const parser = new MongoParser(buildRegistry());
    const throwing = new MongoParser(buildRegistry(true));

    const parseRun = async (input: Record<string, unknown>) => (await parse(parser, input)).filters;
    const leaves = async (input: Record<string, unknown>) => (await parseRun(input)).value;

    it('should keep every digit of bigint text past the safe integer magnitude', async () => {
        expect(await leaves({ seq: { $gt: '9007199254740993' } })).toEqual([
            new Filter(FilterFieldOperator.GREATER_THAN, 'seq', 9007199254740993n),
        ]);
        expect(await leaves({ seq: 7 })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'seq', 7n),
        ]);
    });

    it('should keep a native BigInt exact in equality, ordering and membership', async () => {
        expect(await leaves({ seq: 9007199254740993n })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'seq', 9007199254740993n),
        ]);
        expect(await leaves({ seq: { $gt: 9007199254740993n } })).toEqual([
            new Filter(FilterFieldOperator.GREATER_THAN, 'seq', 9007199254740993n),
        ]);
        expect(await leaves({ seq: { $in: [1n, 9007199254740993n] } })).toEqual([
            new Filter(FilterFieldOperator.IN, 'seq', [1n, 9007199254740993n]),
        ]);
    });

    it('should reject a bigint number past the safe integer magnitude once the policy throws', async () => {
        // a JSON number that large has already lost digits.
        await expectRejected(parse(throwing, { seq: Number.MAX_SAFE_INTEGER + 2 }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
    });

    it('should cast a number on a string field to text', async () => {
        expect(await leaves({ agent: 7 })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'agent', '7'),
        ]);
    });

    it('should keep null a null check on a string field', async () => {
        expect(await leaves({ agent: null })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'agent', null),
        ]);
    });

    it('should cast numeric text on an integer field', async () => {
        expect(await leaves({ age: '7' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'age', 7),
        ]);
    });

    it('should parse a uuid or a null check', async () => {
        expect(await parseRun({ $or: [{ realmId: UUID.toUpperCase() }, { realmId: null }] })).toEqual(
            new Filters(FilterCompoundOperator.OR, [
                new Filter(FilterFieldOperator.EQUAL, 'realmId', UUID),
                new Filter(FilterFieldOperator.EQUAL, 'realmId', null),
            ]),
        );
    });

    it('should keep null as a member of a membership list', async () => {
        expect(await leaves({ realmId: { $in: [UUID, null] } })).toEqual([
            new Filter(FilterFieldOperator.IN, 'realmId', [UUID, null]),
        ]);
    });

    it('should drop an ordering on a boolean field while the policy drops', async () => {
        expect(await leaves({ active: { $gt: 'true' }, age: 7 })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'age', 7),
        ]);
    });

    it('should reject an ordering on a boolean field once the policy throws', async () => {
        await expectRejected(parse(throwing, { active: { $gt: 'true' } }), ErrorCode.FILTER_OPERATOR_TYPE_INVALID);

        // the dialect grammar refuses a boolean ordering bound before any cast.
        await expectRejected(parse(throwing, { active: { $gt: true } }), ErrorCode.KEY_VALUE_INVALID);
    });

    it('should reject a non-numeric value on an integer field once the policy throws', async () => {
        await expectRejected(parse(throwing, { age: 'abc' }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
    });

    it('should keep a calendar date and refuse an epoch number on a date field', async () => {
        expect(await leaves({ startedAt: '2026-01-01' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'startedAt', '2026-01-01'),
        ]);

        await expectRejected(parse(throwing, { startedAt: 1767225600000 }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
    });

    it('should keep an empty value on a string field and refuse it on another type', async () => {
        expect(await leaves({ agent: '' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'agent', ''),
        ]);

        await expectRejected(parse(throwing, { age: '' }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
    });

    it('should read a json field like an untyped one', async () => {
        expect(await leaves({ payload: 7 })).toEqual(await leaves({ attempts: 7 }).then((items) => items.map(
            (leaf) => new Filter((leaf as Filter).operator, 'payload', (leaf as Filter).value),
        )));
        expect(await leaves({ payload: { $in: [1, 'a'] } })).toEqual([
            new Filter(FilterFieldOperator.IN, 'payload', [1, 'a']),
        ]);
    });

    it('should leave an untyped value unchanged', async () => {
        expect(await leaves({ attempts: '007' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'attempts', '007'),
        ]);
    });
});
