/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Filter,
    FilterFieldOperator,
    ParseError,
    SchemaRegistry,
    defineSchema,
} from '@rapiq/core';
import type { IFilters, ObjectLiteral, Query } from '@rapiq/core';
import { flattenIssueItems } from '@ebec/core';
import { SimpleFiltersParser, SimpleParser } from '../../../src';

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
            kind: { type: 'string', enum: ['007', 'agent'] },
            payload: 'json',
            created: 'date',
            day: { type: 'string', format: 'date' },
            at: { type: 'string', format: 'date-time' },
            'attributes.*': 'string',
        },
        filters: {
            allowed: [
                'agent',
                'realmId',
                'age',
                'seq',
                'kind',
                'status',
                'attempts',
                'payload',
                'created',
                'day',
                'at',
                'attributes.*',
            ],
            mapping: { code: 'agent' },
        },
        relations: { allowed: ['owner'] },
        schemaMapping: { owner: 'owner' },
    }));

    registry.add(defineSchema<ObjectLiteral>({
        name: 'owner',
        throwOnFailure,
        types: { name: 'string' },
    }));

    registry.add(defineSchema<ObjectLiteral>({
        name: 'plain',
        throwOnFailure,
    }));

    return registry;
}

type Parse = (
    parser: SimpleParser,
    filters: Record<string, unknown>,
    schema?: string,
) => Promise<Query>;

const runs : [string, Parse][] = [
    ['parse', async (parser, filters, schema) => parser.parse({ filters }, { schema })],
    ['parseAsync', (parser, filters, schema) => parser.parseAsync({ filters }, { schema })],
];

const leaves = (filters: IFilters) => filters.value;

describe.each(runs)('src/parameter/filters (types, %s)', (_, parse) => {
    const parser = new SimpleParser(buildRegistry());
    const throwing = new SimpleParser(buildRegistry(true));

    const parseRun = async (filters: Record<string, unknown>) => leaves((await parse(parser, filters, 'run')).filters);

    describe('bigint', () => {
        it('should keep every digit past the safe integer magnitude', async () => {
            expect(await parseRun({ seq: '>9007199254740993' })).toEqual([
                new Filter(FilterFieldOperator.GREATER_THAN, 'seq', 9007199254740993n),
            ]);
            expect(await parseRun({ seq: '1,9223372036854775807,null' })).toEqual([
                new Filter(FilterFieldOperator.IN, 'seq', [1n, 9223372036854775807n, null]),
            ]);
        });

        it('should keep a native BigInt exact, alone and in a list', async () => {
            expect(await parseRun({ seq: 9007199254740993n })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'seq', 9007199254740993n),
            ]);
            expect(await parseRun({ seq: [0n, 9007199254740993n] })).toEqual([
                new Filter(FilterFieldOperator.IN, 'seq', [0n, 9007199254740993n]),
            ]);
        });

        it('should reject a number past the safe integer magnitude, which already lost digits', async () => {
            const unsafe = Number.MAX_SAFE_INTEGER + 2;

            for (const seq of [unsafe, [1, unsafe]]) {
                await expect(parse(throwing, { seq }, 'run')).rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
            }

            expect(await parseRun({ seq: 7 })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'seq', 7n),
            ]);
        });

        it('should reject a value no 64-bit integer once the policy throws', async () => {
            for (const seq of ['1.5', '9223372036854775808']) {
                await expect(parse(throwing, { seq }, 'run')).rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
            }
        });
    });

    describe('string', () => {
        it('should keep an all-digit value text', async () => {
            expect(await parseRun({ agent: '007' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            ]);
        });

        it('should read null as the null check', async () => {
            expect(await parseRun({ agent: 'null' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', null),
            ]);
            expect(await parseRun({ agent: '!null' })).toEqual([
                new Filter(FilterFieldOperator.NOT_EQUAL, 'agent', null),
            ]);
            expect(await parseRun({ agent: 'NULL' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', null),
            ]);
        });

        it('should keep the negation marker and the value text', async () => {
            expect(await parseRun({ agent: '!007' })).toEqual([
                new Filter(FilterFieldOperator.NOT_EQUAL, 'agent', '007'),
            ]);
            expect(await parseRun({ agent: '!false' })).toEqual([
                new Filter(FilterFieldOperator.NOT_EQUAL, 'agent', 'false'),
            ]);
        });

        it('should keep comparison and membership values text', async () => {
            expect(await parseRun({ agent: '>=10' })).toEqual([
                new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'agent', '10'),
            ]);
            expect(await parseRun({ agent: '007,null' })).toEqual([
                new Filter(FilterFieldOperator.IN, 'agent', ['007', null]),
            ]);
            expect(await parseRun({ agent: '!007,8' })).toEqual([
                new Filter(FilterFieldOperator.NOT_IN, 'agent', ['007', '8']),
            ]);
        });

        it('should stringify typed input values', async () => {
            expect(await parseRun({ agent: 7 })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', '7'),
            ]);
            expect(await parseRun({ agent: [7, true] })).toEqual([
                new Filter(FilterFieldOperator.IN, 'agent', ['7', 'true']),
            ]);
        });

        it('should keep the type of a key reached through an alias', async () => {
            expect(await parseRun({ code: '007' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            ]);
        });

        it('should type a key below a wildcard entry', async () => {
            expect(await parseRun({ 'attributes.code': '007' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'attributes.code', '007'),
            ]);
        });

        it('should honor the type of the schema owning a relation field', async () => {
            expect(await parseRun({ 'owner.name': '007' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'owner.name', '007'),
            ]);
            expect(await parseRun({ owner: { name: '007' } })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'owner.name', '007'),
            ]);
        });
    });

    describe('uuid', () => {
        it('should read null as a null check', async () => {
            expect(await parseRun({ realmId: 'null' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'realmId', null),
            ]);
        });

        it('should keep null as a member of a membership list', async () => {
            expect(await parseRun({ realmId: `${UUID.toUpperCase()},null` })).toEqual([
                new Filter(FilterFieldOperator.IN, 'realmId', [UUID, null]),
            ]);
        });

        it('should canonicalize a uuid', async () => {
            expect(await parseRun({ realmId: UUID.toUpperCase() })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'realmId', UUID),
            ]);
        });
    });

    describe('integer', () => {
        it('should cast numeric text', async () => {
            expect(await parseRun({ age: '7' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'age', 7),
            ]);
        });

        it('should cast the value behind a marker', async () => {
            expect(await parseRun({ age: '>5' })).toEqual([
                new Filter(FilterFieldOperator.GREATER_THAN, 'age', 5),
            ]);
        });

        it('should cast every member of a negated list', async () => {
            expect(await parseRun({ age: '!7,8' })).toEqual([
                new Filter(FilterFieldOperator.NOT_IN, 'age', [7, 8]),
            ]);
        });

        it('should fail a non-numeric value closed while the policy drops', async () => {
            expect(await parseRun({ age: 'abc', agent: '007' })).toEqual([
                new Filter(FilterFieldOperator.IN, 'age', []),
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            ]);
        });

        it('should reject a non-numeric value once the policy throws', async () => {
            let error : ParseError | undefined;

            try {
                await parse(throwing, { age: 'abc' }, 'run');
            } catch (e) {
                error = e as ParseError;
            }

            expect(error).toBeInstanceOf(ParseError);
            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(flattenIssueItems([...(error?.issues ?? [])])).toContainEqual(
                expect.objectContaining({ code: ErrorCode.FILTER_VALUE_TYPE_INVALID }),
            );
        });
    });

    describe('enum', () => {
        it('should match a member spelled like a number', async () => {
            expect(await parseRun({ kind: '007' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'kind', '007'),
            ]);
            expect(await parseRun({ kind: '007,AGENT' })).toEqual([
                new Filter(FilterFieldOperator.IN, 'kind', ['007', 'agent']),
            ]);
        });
    });

    describe('date', () => {
        it('should read a timestamp or a calendar date as a Date', async () => {
            const [leaf] = await parseRun({ created: '>2024-01-02T03:04:05+02:00' });

            expect(leaf).toBeInstanceOf(Filter);
            expect((leaf as Filter).operator).toBe(FilterFieldOperator.GREATER_THAN);
            expect((leaf as Filter).value).toBeInstanceOf(Date);
            expect(((leaf as Filter).value as Date).toISOString()).toBe('2024-01-02T01:04:05.000Z');

            expect(await parseRun({ created: '2024-01-02' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'created', new Date('2024-01-02T00:00:00.000Z')),
            ]);
        });

        it('should keep a native Date', async () => {
            const date = new Date('2024-01-02T03:04:05.000Z');

            expect(await parseRun({ created: date })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'created', date),
            ]);
            expect(await parseRun({ created: [date, null] })).toEqual([
                new Filter(FilterFieldOperator.IN, 'created', [date, null]),
            ]);
        });

        it('should place a Date at an indexed key like any other scalar', async () => {
            const date = new Date('2024-01-01T00:00:00.000Z');

            expect(leaves((await parse(throwing, { 'created.0': date, 'created.1': '2024-01-03' }, 'run')).filters)).toEqual([
                new Filter(FilterFieldOperator.IN, 'created', [date, new Date('2024-01-03T00:00:00.000Z')]),
            ]);
            expect(leaves((await parse(throwing, { 'created.0': date, created: ['2024-01-02'] }, 'run')).filters)).toEqual([
                new Filter(FilterFieldOperator.IN, 'created', [new Date('2024-01-02T00:00:00.000Z')]),
            ]);
        });

        it('should reject an epoch number or digits past milliseconds once the policy throws', async () => {
            for (const created of ['1704164645000', '2024-01-02T03:04:05.1234Z']) {
                await expect(parse(throwing, { created }, 'run')).rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
            }
        });
    });

    describe('date formats', () => {
        it('should keep a calendar date as written and refuse a timestamp', async () => {
            expect(await parseRun({ day: '2024-01-02' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'day', '2024-01-02'),
            ]);

            await expect(parse(throwing, { day: '2024-01-02T00:00:00Z' }, 'run'))
                .rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });

        it('should read a date-time as its UTC ISO string and refuse a calendar date', async () => {
            expect(await parseRun({ at: '2024-01-02T03:04:05+02:00' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'at', '2024-01-02T01:04:05.000Z'),
            ]);

            await expect(parse(throwing, { at: '2024-01-02' }, 'run'))
                .rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });
    });

    describe('json', () => {
        it('should read the text with deserialize', async () => {
            expect(await parseRun({ payload: '7' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'payload', 7),
            ]);
            expect(await parseRun({ payload: '"7"' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'payload', '7'),
            ]);
            expect(await parseRun({ payload: 'John' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'payload', 'John'),
            ]);
            expect(await parseRun({ payload: 'true' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'payload', true),
            ]);
            expect(await parseRun({ payload: '1,a' })).toEqual([
                new Filter(FilterFieldOperator.IN, 'payload', [1, 'a']),
            ]);
        });

        it('should reject an object literal once the policy throws', async () => {
            await expect(parse(throwing, { payload: '{"a":1}' }, 'run'))
                .rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });
    });

    describe('untyped', () => {
        it('should keep coercing an untyped key of a typed schema', async () => {
            expect(await parseRun({ attempts: '007' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'attempts', 7),
            ]);
            expect(await parseRun({ status: 'null' })).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'status', null),
            ]);
        });

        it('should keep coercing in a schema without types', async () => {
            const output = leaves((await parse(parser, { agent: '007', realmId: 'null' }, 'plain')).filters);

            expect(output).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', 7),
                new Filter(FilterFieldOperator.EQUAL, 'realmId', null),
            ]);
        });

        it('should keep a Date of an untyped field as the value', async () => {
            const date = new Date('2024-01-01T00:00:00Z');

            const output = leaves((await parse(throwing, { attempts: date, status: [date] }, 'run')).filters);

            expect(output).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'attempts', date),
                new Filter(FilterFieldOperator.IN, 'status', [date]),
            ]);
        });

        it('should not cast by the types of the schema an adopted filters schema came from', async () => {
            const registry = buildRegistry(true);

            registry.add(defineSchema<ObjectLiteral>({
                name: 'adopting',
                throwOnFailure: true,
                filters: registry.getOrFail('run').filters,
            }));

            const output = leaves((await parse(new SimpleParser(registry), { age: 'x' }, 'adopting')).filters);

            expect(output).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'age', 'x'),
            ]);
        });

        it('should not read a type without a schema of the operation', async () => {
            const output = leaves((await parse(parser, { 'owner.name': '007' })).filters);

            expect(output).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'owner.name', 7),
            ]);
        });
    });
});

describe('src/parameter/filters (types option)', () => {
    it('should type the listed keys of a parse without a schema and add no key rule', () => {
        const parser = new SimpleFiltersParser();
        const types = { agent: 'string', 'attributes.*': 'integer' } as const;

        expect(parser.parse({
            agent: '007', 
            other: '007', 
            attributes: { size: '7', age: 'abc' }, 
        }, { types }).value).toEqual([
            new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            new Filter(FilterFieldOperator.EQUAL, 'other', 7),
            new Filter(FilterFieldOperator.EQUAL, 'attributes.size', 7),
            new Filter(FilterFieldOperator.IN, 'attributes.age', []),
        ]);
    });
});
