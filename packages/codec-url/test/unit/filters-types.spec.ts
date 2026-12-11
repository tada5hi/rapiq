/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    Filter,
    FilterFieldOperator,
    SchemaRegistry,
    and,
    defineQuery,
    defineSchema,
    elemMatch,
    eq,
    gt,
    gte,
    inArray,
    or,
} from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import { ExpressionURLDecoder, ExpressionURLEncoder } from '../../src/expression';
import { SimpleURLDecoder, SimpleURLEncoder } from '../../src/simple';
import { castFilterEncodeValue } from '../../src/utils';

type Owner = {
    id: number,
    name: string,
};

type Run = {
    id: string,
    agent: string,
    status: string,
    priority: number,
    realmId: string | null,
    attempts: number,
    seq: string,
    startedAt: Date,
    createdAt: Date,
    day: string,
    at: string,
    tags: string[],
    payload: Record<string, any>,
    owner: Owner,
};

const UUID = '4f1c2c3e-8a8b-4b5c-9d0e-1f2a3b4c5d6e';

function createRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<Run>({
        name: 'run',
        types: {
            id: { type: 'string', format: 'uuid' },
            agent: 'string',
            status: { type: 'string', enum: ['active', 'inactive'] },
            priority: { type: 'integer', enum: [1, 2] },
            realmId: { type: 'string', format: 'uuid' },
            attempts: 'integer',
            seq: 'bigint',
            startedAt: 'date',
            day: { type: 'string', format: 'date' },
            at: { type: 'string', format: 'date-time' },
            payload: 'json',
            // @ts-expect-error no record key: an entry below a JSON array column,
            // which the element scope of an elemMatch interior never reads.
            'tags.code': { type: 'string', format: 'uuid' },
        },
        filters: {
            arrays: ['tags'],
            mapping: {
                code: 'agent',
                o: 'owner',
            },
        },
        relations: { allowed: ['owner'] },
        schemaMapping: { owner: 'owner' },
    }));

    registry.add(defineSchema<Owner>({
        name: 'owner',
        filters: { allowed: ['name'] },
        types: { name: 'string' },
    }));

    return registry;
}

describe('filters: typed fields round trip', () => {
    const registry = createRegistry();

    describe('expression dialect', () => {
        const encoder = new ExpressionURLEncoder(registry);
        const decoder = new ExpressionURLDecoder(registry);

        it('should round trip json values, quoting a string deserialize would misread', () => {
            const cases : [ReturnType<typeof eq> | ReturnType<typeof inArray>, string][] = [
                [eq('payload', 7), 'eq(payload,\'7\')'],
                [eq('payload', true), 'eq(payload,\'true\')'],
                [eq('payload', 'John'), 'eq(payload,\'John\')'],
                [eq('payload', '7'), 'eq(payload,\'"7"\')'],
                [eq('payload', 'true'), 'eq(payload,\'"true"\')'],
                [eq('payload', 'null'), 'eq(payload,\'"null"\')'],
                [eq('payload', '"x"'), 'eq(payload,\'"\\"x\\""\')'],
                [eq('payload', null), 'eq(payload,null)'],
                [inArray('payload', [1, 'a', '1']), 'in(payload,\'1\',\'a\',\'"1"\')'],
            ];

            for (const [filters, wire] of cases) {
                const query = defineQuery({ filters });
                const encoded = encoder.encode(query, { schema: 'run' });

                expect(decodeURIComponent(encoded!)).toEqual(`filter=${wire}`);
                expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual(query.filters.value);
            }
        });

        it('should refuse a json BigInt the number reading would round', () => {
            const query = defineQuery({ filters: eq('payload', 9007199254740993n as unknown as number) });

            expect(() => encoder.encode(query, { schema: 'run' })).toThrowError(AdapterError);
        });

        it('should round trip a json string whose deserialized form is refused', () => {
            for (const filters of [
                eq('payload', 'NaN'),
                eq('payload', 'undefined'),
                eq('payload', '{"a":1}'),
                eq('payload', '[1]'),
                inArray('payload', ['Infinity', '[2]']),
            ]) {
                const query = defineQuery({ filters });
                const encoded = encoder.encode(query, { schema: 'run' });

                expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual(query.filters.value);
            }
        });

        it('should round trip a Date on a date field and on a date-time field', async () => {
            const date = new Date('2026-01-01T10:00:00.000Z');
            const query = defineQuery({ filters: and(gte('startedAt', date), eq('at', date as unknown as string)) });
            const expected = 'filter=and(gte(startedAt,\'2026-01-01T10:00:00.000Z\'),eq(at,\'2026-01-01T10:00:00.000Z\'))';

            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual(expected);
            expect(decodeURIComponent((await encoder.encodeAsync(query, { schema: 'run' }))!)).toEqual(expected);
            expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual([
                new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'startedAt', date),
                new Filter(FilterFieldOperator.EQUAL, 'at', '2026-01-01T10:00:00.000Z'),
            ]);
        });

        it('should round trip a calendar date of a date format as written', () => {
            const query = defineQuery({ filters: eq('day', '2026-01-01') });
            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual('filter=eq(day,\'2026-01-01\')');
            expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual(query.filters.value);
        });

        it('should encode an all-digit string of a string field quoted and decode it back', () => {
            const query = defineQuery({
                filters: and(
                    eq('agent', '007'),
                    gte('createdAt', '2026-01-01'),
                ),
            });

            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual(
                'filter=and(eq(agent,\'007\'),gte(createdAt,\'2026-01-01\'))',
            );

            const decoded = decoder.decode(encoded!, { schema: 'run' });

            expect(decoded!.filters.value).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
                new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'createdAt', '2026-01-01'),
            ]);
        });

        it('should encode string members and relation fields of string fields', () => {
            const query = defineQuery({
                filters: and(
                    inArray('agent', ['007', 'null']),
                    eq('owner.name', 'true'),
                    elemMatch('owner', eq('name', '08')),
                ),
            });

            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual(
                'filter=and(in(agent,\'007\',\'null\'),eq(owner.name,\'true\'),elemMatch(owner,eq(name,\'08\')))',
            );
        });

        it('should look up the type of an aliased field and an aliased relation', async () => {
            const query = defineQuery({
                filters: and(
                    eq('code', '007'),
                    eq('o.name', '08'),
                ),
            });
            const expected = 'filter=and(eq(agent,\'007\'),eq(owner.name,\'08\'))';

            expect(decodeURIComponent(encoder.encode(query, { schema: 'run' })!)).toEqual(expected);
            expect(decodeURIComponent((await encoder.encodeAsync(query, { schema: 'run' }))!)).toEqual(expected);
            expect(decodeURIComponent(encoder.encodeFilters(query.filters, { schema: 'run' })!)).toEqual(expected);
            expect(decodeURIComponent((await encoder.encodeFiltersAsync(query.filters, { schema: 'run' }))!))
                .toEqual(expected);
        });

        it('should encode uuid, date, enum and integer values so the decoder reads them exactly', async () => {
            const query = defineQuery({
                filters: and(
                    eq('id', UUID.toUpperCase()),
                    gte('startedAt', new Date('2026-01-01T00:00:00.000Z')),
                    eq('status', 'ACTIVE'),
                    inArray('priority', [2]),
                    gt('attempts', 5),
                ),
            });

            const expected = 'filter=and(' +
                `eq(id,'${UUID}'),` +
                'gte(startedAt,\'2026-01-01T00:00:00.000Z\'),' +
                'eq(status,\'active\'),' +
                'in(priority,\'2\'),' +
                'gt(attempts,\'5\'))';

            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual(expected);
            expect(decodeURIComponent((await encoder.encodeAsync(query, { schema: 'run' }))!)).toEqual(expected);

            const decoded = decoder.decode(encoded!, { schema: 'run' });

            expect(decoded!.filters.value).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'id', UUID),
                new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'startedAt', new Date('2026-01-01T00:00:00.000Z')),
                new Filter(FilterFieldOperator.EQUAL, 'status', 'active'),
                new Filter(FilterFieldOperator.IN, 'priority', [2]),
                new Filter(FilterFieldOperator.GREATER_THAN, 'attempts', 5),
            ]);
        });

        it('should round trip a bigint value past the safe integer magnitude', async () => {
            const big = 9007199254740993n;

            for (const value of ['9007199254740993', big]) {
                const query = defineQuery({ filters: gt('seq', value as string) });
                const encoded = encoder.encode(query, { schema: 'run' });

                expect(decodeURIComponent(encoded!)).toEqual('filter=gt(seq,\'9007199254740993\')');
                expect(decodeURIComponent((await encoder.encodeAsync(query, { schema: 'run' }))!)).toEqual(
                    'filter=gt(seq,\'9007199254740993\')',
                );
                expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual([
                    new Filter(FilterFieldOperator.GREATER_THAN, 'seq', big),
                ]);
            }
        });

        it('should refuse an untyped BigInt the decoder would read back with lost digits', () => {
            const unsafe = defineQuery({ filters: eq('attempts', 9007199254740993n as unknown as number) });

            expect(() => encoder.encode(unsafe)).toThrowError(AdapterError);

            const safe = defineQuery({ filters: eq('attempts', 5n as unknown as number) });

            expect(decodeURIComponent(encoder.encode(safe)!)).toEqual('filter=eq(attempts,\'5\')');
        });

        it('should round trip a null check next to a uuid', async () => {
            const query = defineQuery({ filters: or(eq('realmId', UUID), eq('realmId', null)) });
            const expected = `filter=or(eq(realmId,'${UUID}'),eq(realmId,null))`;

            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual(expected);
            expect(decodeURIComponent((await encoder.encodeAsync(query, { schema: 'run' }))!)).toEqual(expected);

            const decoded = decoder.decode(encoded!, { schema: 'run' });

            expect(decoded!.filters.operator).toEqual('or');
            expect(decoded!.filters.value).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'realmId', UUID),
                new Filter(FilterFieldOperator.EQUAL, 'realmId', null),
            ]);
        });

        it('should leave the interior of a JSON array column untyped, as the decoder does', () => {
            const query = defineQuery({ filters: elemMatch('tags', eq('code', 7)) });
            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual('filter=elemMatch(tags,eq(code,\'7\'))');
            expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual([
                new Filter(FilterFieldOperator.ELEM_MATCH, 'tags', new Filter(FilterFieldOperator.EQUAL, 'code', 7)),
            ]);
            expect(() => encoder.encode(defineQuery({ filters: elemMatch('tags', eq('code', '007')) }), { schema: 'run' }))
                .toThrowError(AdapterError);
        });

        it('should keep the interior of a JSON array column untyped on every pass', () => {
            const upper = UUID.toUpperCase();
            const query = defineQuery({ filters: elemMatch('tags', eq('code', upper)) });
            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual(`filter=elemMatch(tags,eq(code,'${upper}'))`);
            expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual(query.filters.value);
        });

        it('should not type a JSON array interior through a wildcard entry', () => {
            const wildcards = new SchemaRegistry();

            wildcards.add(defineSchema<ObjectLiteral>({
                name: 'item',
                types: { tags: 'json', 'tags.*': { type: 'string', format: 'uuid' } },
                filters: { allowed: ['tags', 'tags.*'], arrays: ['tags'] },
            }));

            const value = UUID.replace(/-/g, '');
            const query = defineQuery({ filters: elemMatch('tags', eq('name', value)) });
            const encoded = new ExpressionURLEncoder(wildcards).encode(query, { schema: 'item' });

            expect(new ExpressionURLDecoder(wildcards).decode(encoded!, { schema: 'item' })!.filters.value)
                .toEqual(query.filters.value);
        });

        it('should honor the call-time strict override when looking a type up', () => {
            const strict = new SchemaRegistry();

            strict.add(defineSchema<ObjectLiteral>({
                name: 'job',
                strict: true,
                types: { agent: 'string' },
            }));

            const query = defineQuery({ filters: eq('agent', '007') });
            const encoded = new ExpressionURLEncoder(strict).encode(query, { schema: 'job', strict: false });

            expect(decodeURIComponent(encoded!)).toEqual('filter=eq(agent,\'007\')');
        });

        it('should keep refusing a string that coerces without a declaration', () => {
            expect(() => encoder.encode(defineQuery({ filters: eq('agent', '007') })))
                .toThrowError(AdapterError);
            expect(() => encoder.encode(defineQuery({ filters: eq('status', '007') }), { schema: 'owner' }))
                .toThrowError(AdapterError);
        });

        it('should encode and decode schemaless as before, next to typed schemas', () => {
            const query = defineQuery({
                filters: and(
                    eq('attempts', '5'),
                    or(eq('realmId', UUID), eq('realmId', null)),
                ),
            });

            const encoded = encoder.encode(query);

            expect(decodeURIComponent(encoded!)).toEqual(
                `filter=and(eq(attempts,'5'),or(eq(realmId,'${UUID}'),eq(realmId,null)))`,
            );

            const decoded = decoder.decode(encoded!);

            expect(decoded!.filters.value[0]).toEqual(new Filter(FilterFieldOperator.EQUAL, 'attempts', 5));
            expect(() => encoder.encode(defineQuery({ filters: gte('startedAt', new Date()) })))
                .toThrowError(AdapterError);
        });
    });

    describe('simple dialect', () => {
        const encoder = new SimpleURLEncoder(registry);
        const decoder = new SimpleURLDecoder(registry);

        it('should round trip json values, quoting a string deserialize would misread', () => {
            const cases : [ReturnType<typeof eq> | ReturnType<typeof inArray>, string][] = [
                [eq('payload', 7), '7'],
                [eq('payload', true), 'true'],
                [eq('payload', 'John'), 'John'],
                [eq('payload', '7'), '"7"'],
                [eq('payload', 'true'), '"true"'],
                [eq('payload', 'null'), '"null"'],
                [eq('payload', '"x"'), '"\\"x\\""'],
                [eq('payload', null), 'null'],
                [inArray('payload', [1, 'a', '1']), '1,a,"1"'],
            ];

            for (const [filters, wire] of cases) {
                const query = defineQuery({ filters });
                const encoded = encoder.encode(query, { schema: 'run' });

                expect(decodeURIComponent(encoded!)).toEqual(`filter[payload]=${wire}`);
                expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual(query.filters.value);
            }
        });

        it('should refuse a json BigInt the number reading would round', () => {
            const query = defineQuery({ filters: eq('payload', 9007199254740993n as unknown as number) });

            expect(() => encoder.encode(query, { schema: 'run' })).toThrowError(AdapterError);
        });

        it('should round trip a json string whose deserialized form is refused', () => {
            for (const filters of [
                eq('payload', 'NaN'),
                eq('payload', 'undefined'),
                eq('payload', '{"a":1}'),
                eq('payload', '[1]'),
                inArray('payload', ['Infinity', '[2]']),
            ]) {
                const query = defineQuery({ filters });
                const encoded = encoder.encode(query, { schema: 'run' });

                expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual(query.filters.value);
            }
        });

        it('should round trip a Date on a date field and on a date-time field', () => {
            const date = new Date('2026-01-01T10:00:00.000Z');
            const query = defineQuery({ filters: and(gte('startedAt', date), eq('at', date as unknown as string)) });
            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual(
                'filter[startedAt]=>=2026-01-01T10:00:00.000Z&filter[at]=2026-01-01T10:00:00.000Z',
            );
            expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual([
                new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'startedAt', date),
                new Filter(FilterFieldOperator.EQUAL, 'at', '2026-01-01T10:00:00.000Z'),
            ]);
        });

        it('should refuse a Date the field type refuses or an untyped field reads as text', () => {
            const date = new Date('2026-01-01T10:00:00.000Z');

            for (const filters of [eq('agent', date as unknown as string), eq('payload', date as unknown as string)]) {
                expect(() => encoder.encode(defineQuery({ filters }), { schema: 'run' })).toThrowError(AdapterError);
            }

            expect(() => encoder.encode(defineQuery({ filters: eq('created', date as unknown as string) })))
                .toThrowError(AdapterError);
        });

        it('should round trip an all-digit string of a string field', () => {
            const encoded = encoder.encode(defineQuery({ filters: eq('agent', '007') }), { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual('filter[agent]=007');

            const decoded = decoder.decode(encoded!, { schema: 'run' });

            expect(decoded!.filters.value).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            ]);
        });

        it('should round trip a null check on a string field', async () => {
            for (const [field, wire] of [['agent', 'agent'], ['owner.name', 'owner.name'], ['code', 'agent'], ['o.name', 'owner.name']]) {
                const query = defineQuery({ filters: eq(field!, null) });
                const encoded = encoder.encode(query, { schema: 'run' });

                expect(decodeURIComponent(encoded!)).toEqual(`filter[${wire}]=null`);
                await expect(encoder.encodeAsync(query, { schema: 'run' })).resolves.toEqual(encoded);

                const decoded = decoder.decode(encoded!, { schema: 'run' });

                expect((decoded!.filters.value[0] as Filter).value).toBeNull();
            }
        });

        it('should refuse the text null on a typed field, which the wire reads as the null check', async () => {
            const queries = [
                eq('agent', 'null'),
                eq('o.name', 'NULL'),
                inArray('agent', ['007', 'Null']),
            ];

            for (const filters of queries) {
                const query = defineQuery({ filters });

                expect(() => encoder.encode(query, { schema: 'run' }))
                    .toThrowError(expect.objectContaining({ feature: 'filters:value:null-text' }));
                await expect(encoder.encodeAsync(query, { schema: 'run' }))
                    .rejects.toThrowError(AdapterError);
                expect(() => encoder.encodeFilters(query.filters, { schema: 'run' }))
                    .toThrowError(AdapterError);
                await expect(encoder.encodeFiltersAsync(query.filters, { schema: 'run' }))
                    .rejects.toThrowError(AdapterError);
            }
        });

        it('should refuse a value the decoder would trim, typed or untyped', () => {
            const queries = [
                eq('agent', ' John '),
                inArray('agent', ['John', 'Doe ']),
                eq('createdAt', ' 2026-01-01'),
                inArray('createdAt', [' 2026-01-01', '2026-01-02']),
            ];

            for (const filters of queries) {
                const query = defineQuery({ filters });

                expect(() => encoder.encode(query, { schema: 'run' })).toThrowError(AdapterError);
                expect(() => encoder.encode(query)).toThrowError(AdapterError);
            }
        });

        it('should keep encoding a null on an untyped field', () => {
            const encoded = encoder.encode(defineQuery({ filters: eq('createdAt', null) }), { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual('filter[createdAt]=null');
        });

        it('should encode uuid, date, enum and integer values so the decoder reads them exactly', async () => {
            const query = defineQuery({
                filters: and(
                    eq('id', UUID.toUpperCase()),
                    gte('startedAt', new Date('2026-01-01T00:00:00.000Z')),
                    eq('status', 'ACTIVE'),
                    inArray('priority', [1, 2]),
                    gt('attempts', 5),
                ),
            });

            const expected = `filter[id]=${UUID}&` +
                'filter[startedAt]=>=2026-01-01T00:00:00.000Z&' +
                'filter[status]=active&' +
                'filter[priority]=1,2&' +
                'filter[attempts]=>5';

            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual(expected);
            expect(decodeURIComponent((await encoder.encodeAsync(query, { schema: 'run' }))!)).toEqual(expected);

            const decoded = decoder.decode(encoded!, { schema: 'run' });

            expect(decoded!.filters.value).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'id', UUID),
                new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'startedAt', new Date('2026-01-01T00:00:00.000Z')),
                new Filter(FilterFieldOperator.EQUAL, 'status', 'active'),
                new Filter(FilterFieldOperator.IN, 'priority', [1, 2]),
                new Filter(FilterFieldOperator.GREATER_THAN, 'attempts', 5),
            ]);
        });

        it('should round trip a bigint value past the safe integer magnitude', () => {
            const big = 9007199254740993n;
            const query = defineQuery({ filters: inArray('seq', [big as unknown as string, null]) });
            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual('filter[seq]=9007199254740993,null');
            expect(decoder.decode(encoded!, { schema: 'run' })!.filters.value).toEqual([
                new Filter(FilterFieldOperator.IN, 'seq', [big, null]),
            ]);
        });

        it('should refuse an untyped BigInt the decoder would read back with lost digits', () => {
            const unsafe = defineQuery({ filters: eq('attempts', 9007199254740993n as unknown as number) });

            expect(() => encoder.encode(unsafe)).toThrowError(AdapterError);

            const safe = defineQuery({ filters: eq('attempts', 5n as unknown as number) });

            expect(decodeURIComponent(encoder.encode(safe)!)).toEqual('filter[attempts]=5');
        });

        it('should round trip a null check next to a uuid in the list form', async () => {
            const query = defineQuery({ filters: inArray('realmId', [UUID, null]) });
            const expected = `filter[realmId]=${UUID},null`;

            const encoded = encoder.encode(query, { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual(expected);
            expect(decodeURIComponent((await encoder.encodeAsync(query, { schema: 'run' }))!)).toEqual(expected);

            const decoded = decoder.decode(encoded!, { schema: 'run' });

            expect(decoded!.filters.value).toEqual([
                new Filter(FilterFieldOperator.IN, 'realmId', [UUID, null]),
            ]);
        });

        it('should encode and decode schemaless as before, next to typed schemas', () => {
            const query = defineQuery({
                filters: and(
                    eq('agent', '007'),
                    inArray('realmId', [UUID, null]),
                ),
            });

            const encoded = encoder.encode(query);

            expect(decodeURIComponent(encoded!)).toEqual(`filter[agent]=007&filter[realmId]=${UUID},null`);

            const decoded = decoder.decode(encoded!);

            expect(decoded!.filters.value).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', 7),
                new Filter(FilterFieldOperator.IN, 'realmId', [UUID, null]),
            ]);
        });
    });
});

describe('castFilterEncodeValue', () => {
    it('should pass an enum value of another case through unchanged', () => {
        // deliberate: the encoder matches enum members exactly and lets
        // the decoder fold the case (or refuse it, for a case-sensitive
        // field); folding here would accept what the decoder refuses.
        expect(castFilterEncodeValue({ type: 'string', enum: ['active'] }, 'eq', 'ACTIVE')).toEqual('ACTIVE');
    });

    it('should refuse a value whose wire text the type would accept', () => {
        expect(() => castFilterEncodeValue({ type: 'string', enum: ['true'] }, 'eq', true)).toThrowError(AdapterError);
        expect(() => castFilterEncodeValue({ type: 'string', enum: ['true'] }, 'in', [true, null])).toThrowError(AdapterError);
    });

    it('should refuse a BigInt whose wire text the type would accept', () => {
        expect(() => castFilterEncodeValue({ type: 'string', enum: ['5'] }, 'eq', 5n)).toThrowError(AdapterError);
    });

    it('should leave a refusal the decoder repeats to the decoder', () => {
        expect(castFilterEncodeValue('integer', 'eq', 1.5)).toEqual(1.5);
        expect(castFilterEncodeValue({ type: 'string', format: 'uuid' }, 'eq', true)).toEqual(true);
    });

    it('should write a Date of a date field as its ISO string', () => {
        const date = new Date('2026-01-01T10:00:00.000Z');

        expect(castFilterEncodeValue('date', 'eq', date)).toEqual('2026-01-01T10:00:00.000Z');
        expect(castFilterEncodeValue('date', 'in', [date, null])).toEqual(['2026-01-01T10:00:00.000Z', null]);
    });

    it('should quote a json string deserialize would misread', () => {
        expect(castFilterEncodeValue('json', 'eq', '7')).toEqual('"7"');
        expect(castFilterEncodeValue('json', 'eq', 'John')).toEqual('John');
        expect(castFilterEncodeValue('json', 'eq', 'NaN')).toEqual('"NaN"');
        expect(castFilterEncodeValue('json', 'eq', '{"a":1}')).toEqual(JSON.stringify('{"a":1}'));
        expect(castFilterEncodeValue('json', 'in', ['false', 1, null])).toEqual(['"false"', '1', null]);
    });
});
