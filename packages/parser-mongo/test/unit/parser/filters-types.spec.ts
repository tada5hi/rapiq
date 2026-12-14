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
import type { IFilters, ObjectLiteral, Query } from '@rapiq/core';
import { flattenIssueItems } from '@ebec/core';
import { MongoFiltersParser, MongoParser } from '../../../src';
import type { MongoFiltersParseOptions } from '../../../src';

const UUID = '3f2a5c1e-8b7d-4e2f-9a1b-0c3d5e7f9a2b';

function buildRegistry(throwOnFailure?: boolean) {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'run',
        throwOnFailure,
        types: {
            agent: 'string',
            realmId: { type: 'string', format: 'uuid' },
            age: 'integer',
            seq: 'bigint',
            active: 'boolean',
            startedAt: 'date',
            day: { type: 'string', format: 'date' },
            at: { type: 'string', format: 'date-time' },
            payload: 'json',
        },
        filters: { allowed: ['agent', 'realmId', 'age', 'seq', 'active', 'startedAt', 'day', 'at', 'attempts', 'payload'] },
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

    it('should fail an ordering on a boolean field closed while the policy drops', async () => {
        expect(await leaves({ active: { $gt: 'true' }, age: 7 })).toEqual([
            new Filter(FilterFieldOperator.IN, 'active', []),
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

    it('should read a calendar date or a timestamp as a Date and refuse an epoch number on a date field', async () => {
        expect(await leaves({ startedAt: '2026-01-01' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'startedAt', new Date('2026-01-01T00:00:00.000Z')),
        ]);
        expect(await leaves({ startedAt: { $lt: '2026-01-01T02:00:00+02:00' } })).toEqual([
            new Filter(FilterFieldOperator.LESS_THAN, 'startedAt', new Date('2026-01-01T00:00:00.000Z')),
        ]);

        await expectRejected(parse(throwing, { startedAt: 1767225600000 }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
        await expectRejected(parse(throwing, { startedAt: '2026-01-01T00:00:00.1234Z' }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
    });

    it('should keep a native Date literal on a date field', async () => {
        const date = new Date('2026-01-01T10:00:00.000Z');

        expect(await leaves({ startedAt: { $gte: date } })).toEqual([
            new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'startedAt', date),
        ]);
    });

    it('should keep a calendar date as written and refuse a timestamp or a Date on a date format', async () => {
        expect(await leaves({ day: '2026-01-01' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'day', '2026-01-01'),
        ]);

        await expectRejected(parse(throwing, { day: '2026-01-01T00:00:00Z' }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
        await expectRejected(parse(throwing, { day: new Date('2026-01-01T00:00:00Z') }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
    });

    it('should read a date-time or a Date as its UTC ISO string and refuse a calendar date on a date-time format', async () => {
        expect(await leaves({ at: '2026-01-01T02:00:00+02:00' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'at', '2026-01-01T00:00:00.000Z'),
        ]);
        expect(await leaves({ at: new Date('2026-01-01T00:00:00Z') })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'at', '2026-01-01T00:00:00.000Z'),
        ]);

        await expectRejected(parse(throwing, { at: '2026-01-01' }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
    });

    it('should keep an empty value on a string field and refuse it on another type', async () => {
        expect(await leaves({ agent: '' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'agent', ''),
        ]);

        await expectRejected(parse(throwing, { age: '' }), ErrorCode.FILTER_VALUE_TYPE_INVALID);
    });

    it('should keep a native json value as given', async () => {
        expect(await leaves({ payload: 7 })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'payload', 7),
        ]);
        expect(await leaves({ payload: '7' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'payload', '7'),
        ]);
        expect(await leaves({ payload: 'true' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'payload', 'true'),
        ]);
        expect(await leaves({ payload: '"7"' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'payload', '"7"'),
        ]);
        expect(await leaves({ payload: 'John' })).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'payload', 'John'),
        ]);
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

type ParseFilters = (
    input: Record<string, unknown>,
    options?: MongoFiltersParseOptions,
    parser?: MongoFiltersParser,
) => Promise<IFilters>;

const filterRuns : [string, ParseFilters][] = [
    ['parse', async (input, options, parser = new MongoFiltersParser()) => parser.parse(input, options)],
    ['parseAsync', (input, options, parser = new MongoFiltersParser()) => parser.parseAsync(input, options)],
];

describe.each(filterRuns)('src/parameter/filters (types option, %s)', (_, parse) => {
    const schema = defineSchema<ObjectLiteral>({
        name: 'user',
        types: {
            active: 'boolean',
            age: 'integer',
            'attributes.*': 'integer',
        },
    });
    const strict = {
        types: schema.types, 
        typesStrict: true, 
        throwOnFailure: true, 
    };

    it('should apply the types and no key rule', async () => {
        expect((await parse({
            'attributes.size': '7', 
            active: 'true', 
            other: '1', 
        }, { types: schema.types })).value).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'attributes.size', 7),
            new Filter(FilterFieldOperator.EQUAL, 'active', true),
            new Filter(FilterFieldOperator.EQUAL, 'other', '1'),
        ]);
    });

    it('should refuse a converting value under typesStrict, never an untyped key', async () => {
        await expectRejected(parse({ team: 'ops', active: 'true' }, strict), ErrorCode.FILTER_VALUE_TYPE_INVALID);
        await expectRejected(parse({ 'attributes.size': '7' }, strict), ErrorCode.FILTER_VALUE_TYPE_INVALID);

        expect((await parse({
            team: 'ops', 
            active: true, 
            'attributes.size': 7, 
        }, strict)).value).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'team', 'ops'),
            new Filter(FilterFieldOperator.EQUAL, 'active', true),
            new Filter(FilterFieldOperator.EQUAL, 'attributes.size', 7),
        ]);
    });

    it('should keep only the elements of a list the type does not convert while the policy drops', async () => {
        const options = { types: schema.types, typesStrict: true };

        expect((await parse({ age: { $in: [7, '8'] }, active: 'true' }, options)).value).toEqual([
            new Filter(FilterFieldOperator.IN, 'age', [7]),
            new Filter(FilterFieldOperator.IN, 'active', []),
        ]);
        await expectRejected(parse({ age: { $in: [7, '8'] } }, strict), ErrorCode.FILTER_VALUE_TYPE_INVALID);
    });

    it('should keep the key rules of a parse without a schema', async () => {
        // an escaped dot is no key of a schema-less parse, typed or not.
        await expectRejected(parse({ 'attributes.a\\.b': 7 }, { throwOnFailure: true }), ErrorCode.KEY_INVALID);
        await expectRejected(parse({ 'attributes.a\\.b': 7 }, strict), ErrorCode.KEY_INVALID);
    });

    it('should apply typesStrict to the types of a schema', async () => {
        const parser = new MongoFiltersParser(buildRegistry(true));

        await expectRejected(parse({ age: '7' }, { schema: 'run', typesStrict: true }, parser), ErrorCode.FILTER_VALUE_TYPE_INVALID);
        expect((await parse({ age: '7' }, { schema: 'run' }, parser)).value).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'age', 7),
        ]);
    });

    it('should ignore typesStrict without any type', async () => {
        expect((await parse({ active: 'true' }, { typesStrict: true, throwOnFailure: true })).value).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'active', 'true'),
        ]);
    });

    it('should refuse types next to a schema', async () => {
        await expect(parse({ age: 7 }, { schema, types: schema.types })).rejects
            .toMatchObject({ code: ErrorCode.SCHEMA_OPTIONS_CONFLICT });
    });
});
