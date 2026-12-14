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
import { ExpressionFiltersParser, ExpressionParser } from '../../../src';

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
            score: 'number',
            payload: 'json',
            status: { type: 'string', enum: [' pending ', 'active'] },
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
                'score',
                'attempts',
                'payload',
                'status',
                'createdAt',
                'created',
                'day',
                'at',
                'owner',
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

    return registry;
}

type Parse = (parser: ExpressionParser, filters: string, schema?: string) => Promise<Query>;

const runs : [string, Parse][] = [
    ['parse', async (parser, filters, schema) => parser.parse({ filters }, { schema })],
    ['parseAsync', (parser, filters, schema) => parser.parseAsync({ filters }, { schema })],
];

describe.each(runs)('src/parameter/filters (types, %s)', (_, parse) => {
    const parser = new ExpressionParser(buildRegistry());
    const throwing = new ExpressionParser(buildRegistry(true));

    const parseRun = async (input: string) => (await parse(parser, input, 'run')).filters;
    const leaves = async (input: string) => (await parseRun(input)).value;

    describe('bigint', () => {
        it('should keep every digit past the safe integer magnitude', async () => {
            expect(await leaves('gt(seq,\'9007199254740993\')')).toEqual([
                new Filter(FilterFieldOperator.GREATER_THAN, 'seq', 9007199254740993n),
            ]);
            expect(await leaves('in(seq,\'1\',\'9223372036854775807\',null)')).toEqual([
                new Filter(FilterFieldOperator.IN, 'seq', [1n, 9223372036854775807n, null]),
            ]);
        });

        it('should reject a value no 64-bit integer once the policy throws', async () => {
            for (const input of ['eq(seq,\'1.5\')', 'eq(seq,\'9223372036854775808\')']) {
                let error : ParseError | undefined;

                try {
                    await parse(throwing, input, 'run');
                } catch (e) {
                    error = e as ParseError;
                }

                expect(flattenIssueItems([...(error?.issues ?? [])])).toContainEqual(
                    expect.objectContaining({ code: ErrorCode.FILTER_VALUE_TYPE_INVALID }),
                );
            }
        });
    });

    describe('string', () => {
        it('should keep a quoted all-digit value text', async () => {
            expect(await leaves('eq(agent,\'007\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            ]);
        });

        it('should keep quoted literals verbatim', async () => {
            expect(await leaves('eq(agent,\'null\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', 'null'),
            ]);
            expect(await leaves('eq(agent,\'true\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', 'true'),
            ]);
            expect(await leaves('eq(agent,\' 7 \')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', ' 7 '),
            ]);
            expect(await leaves('gt(agent,\'10\')')).toEqual([
                new Filter(FilterFieldOperator.GREATER_THAN, 'agent', '10'),
            ]);
            expect(await leaves('in(agent,\'007\',\'null\')')).toEqual([
                new Filter(FilterFieldOperator.IN, 'agent', ['007', 'null']),
            ]);
            expect(await leaves('not(eq(agent,\'007\'))')).toEqual([
                new Filter(FilterFieldOperator.NOT_EQUAL, 'agent', '007'),
            ]);
        });

        it('should keep the bare null literal null', async () => {
            expect(await leaves('eq(agent,null)')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', null),
            ]);
        });

        it('should keep the type of a key reached through an alias', async () => {
            expect(await leaves('eq(code,\'007\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            ]);
        });

        it('should type a key below a wildcard entry', async () => {
            expect(await leaves('eq(attributes.code,\'007\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'attributes.code', '007'),
            ]);
        });

        it('should honor the type of the schema owning a relation field', async () => {
            expect(await leaves('eq(owner.name,\'007\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'owner.name', '007'),
            ]);
            expect(await leaves('elemMatch(owner,eq(name,\'007\'))')).toEqual([new Filter(
                FilterFieldOperator.ELEM_MATCH,
                'owner',
                new Filter(FilterFieldOperator.EQUAL, 'name', '007'),
            )]);
        });
    });

    describe('uuid', () => {
        it('should parse a uuid or a null check', async () => {
            const expected = new Filters(FilterCompoundOperator.OR, [
                new Filter(FilterFieldOperator.EQUAL, 'realmId', UUID),
                new Filter(FilterFieldOperator.EQUAL, 'realmId', null),
            ]);

            expect(await parseRun(`or(eq(realmId,'${UUID}'),eq(realmId,null))`)).toEqual(expected);
            expect(await parseRun(`or(eq(realmId,'${UUID.toUpperCase()}'),eq(realmId,null))`)).toEqual(expected);
        });

        it('should keep null as a member of a membership list', async () => {
            const expected = [new Filter(FilterFieldOperator.IN, 'realmId', [UUID, null])];

            expect(await leaves(`in(realmId,'${UUID}',null)`)).toEqual(expected);
            expect(await leaves(`in(realmId,'${UUID.toUpperCase()}',null)`)).toEqual(expected);
        });
    });

    describe('number', () => {
        it('should cast quoted numeric text', async () => {
            expect(await leaves('eq(age,\'7\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'age', 7),
            ]);
            expect(await leaves('gte(age,\'7\')')).toEqual([
                new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'age', 7),
            ]);
            expect(await leaves('lt(score,\'1.5\')')).toEqual([
                new Filter(FilterFieldOperator.LESS_THAN, 'score', 1.5),
            ]);
        });

        it('should trim quoted content like an untyped value', async () => {
            expect(await leaves('eq(age,\' 7 \')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'age', 7),
            ]);
            expect(await leaves(`in(realmId,' ${  UUID  } ',null)`)).toEqual([
                new Filter(FilterFieldOperator.IN, 'realmId', [UUID, null]),
            ]);
        });

        it('should keep an enum member carrying whitespace as written', async () => {
            expect(await leaves('eq(status,\' pending \')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'status', ' pending '),
            ]);
            expect(await leaves('eq(status,\' active \')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'status', 'active'),
            ]);
        });

        it('should keep an empty value on a string field and refuse it on another type', async () => {
            expect(await leaves('eq(agent,\'\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', ''),
            ]);
            expect(await leaves('and(eq(age,\'\'),eq(agent,\'007\'))')).toEqual([
                new Filter(FilterFieldOperator.IN, 'age', []),
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            ]);

            for (const input of ['eq(age,\'\')', 'eq(age,\' \')']) {
                await expect(parse(throwing, input, 'run')).rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
            }
        });

        it('should fail a non-numeric value closed while the policy drops', async () => {
            expect(await leaves('and(eq(age,\'abc\'),eq(agent,\'007\'))')).toEqual([
                new Filter(FilterFieldOperator.IN, 'age', []),
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            ]);
        });

        it('should reject a non-numeric value once the policy throws', async () => {
            let error : ParseError | undefined;

            try {
                await parse(throwing, 'eq(age,\'abc\')', 'run');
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

    describe('date', () => {
        it('should read a timestamp or a calendar date as a Date', async () => {
            const [leaf] = await leaves('gt(created,\' 2024-01-02T03:04:05+02:00 \')');

            expect((leaf as Filter).value).toBeInstanceOf(Date);
            expect(((leaf as Filter).value as Date).toISOString()).toBe('2024-01-02T01:04:05.000Z');

            expect(await leaves('in(created,\'2024-01-02\',null)')).toEqual([
                new Filter(FilterFieldOperator.IN, 'created', [new Date('2024-01-02T00:00:00.000Z'), null]),
            ]);
        });

        it('should reject an epoch number or digits past milliseconds once the policy throws', async () => {
            for (const value of ['1704164645000', '2024-01-02T03:04:05.1234Z']) {
                await expect(parse(throwing, `eq(created,'${value}')`, 'run'))
                    .rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
            }
        });
    });

    describe('date formats', () => {
        it('should keep a calendar date as written and refuse a timestamp', async () => {
            expect(await leaves('eq(day,\'2024-01-02\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'day', '2024-01-02'),
            ]);

            await expect(parse(throwing, 'eq(day,\'2024-01-02T00:00:00Z\')', 'run'))
                .rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });

        it('should read a date-time as its UTC ISO string and refuse a calendar date', async () => {
            expect(await leaves('eq(at,\'2024-01-02T03:04:05+02:00\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'at', '2024-01-02T01:04:05.000Z'),
            ]);

            await expect(parse(throwing, 'eq(at,\'2024-01-02\')', 'run'))
                .rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });
    });

    describe('json', () => {
        it('should read the quoted content with deserialize', async () => {
            expect(await leaves('eq(payload,\'7\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'payload', 7),
            ]);
            expect(await leaves('eq(payload,\'"7"\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'payload', '7'),
            ]);
            expect(await leaves('eq(payload,\'John\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'payload', 'John'),
            ]);
            expect(await leaves('eq(payload,\' true \')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'payload', true),
            ]);
            expect(await leaves('in(payload,\'1\',\'a\')')).toEqual([
                new Filter(FilterFieldOperator.IN, 'payload', [1, 'a']),
            ]);
        });

        it('should keep text that is no JSON as written', async () => {
            expect(await leaves('eq(payload,\' John \')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'payload', ' John '),
            ]);
        });

        it('should reject an object literal once the policy throws', async () => {
            await expect(parse(throwing, 'eq(payload,\'{"a":1}\')', 'run'))
                .rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });
    });

    describe('untyped', () => {
        it('should keep coercing quoted values of an untyped key', async () => {
            expect(await leaves('eq(attempts,\'007\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'attempts', 7),
            ]);
            expect(await leaves('eq(attempts,\'null\')')).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'attempts', null),
            ]);
            expect(await leaves('gte(createdAt,\'2026-01-01\')')).toEqual([
                new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'createdAt', '2026-01-01'),
            ]);
        });

        it('should refuse a bare value of a typed key like of an untyped one', async () => {
            await expect(parse(parser, 'eq(attempts,7)', 'run')).rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
            await expect(parse(parser, 'eq(agent,007)', 'run')).rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });

        it('should not read a type without a schema of the operation', async () => {
            const query = await parse(parser, 'and(eq(owner.name,\'007\'),eq(agent,\'null\'))');

            expect(query.filters.value).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'owner.name', 7),
                new Filter(FilterFieldOperator.EQUAL, 'agent', null),
            ]);
        });
    });
});

describe('src/parameter/filters (types option)', () => {
    it('should refuse the types option instead of skipping the check', async () => {
        const parser = new ExpressionFiltersParser();
        const options = { types: { age: 'integer' as const } };
        const refusal = { code: ErrorCode.SCHEMA_OPTION_UNSUPPORTED };

        expect(() => parser.parse("eq(age, '5')", options)).toThrow(expect.objectContaining(refusal));
        await expect(parser.parseAsync("eq(age, '5')", options)).rejects.toMatchObject(refusal);
        expect(() => parser.parse(undefined, options)).toThrow(expect.objectContaining(refusal));
        await expect(parser.parseAsync(null, options)).rejects.toMatchObject(refusal);
    });
});
