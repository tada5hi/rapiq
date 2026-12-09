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
    gte,
    inArray,
} from '@rapiq/core';
import { ExpressionURLDecoder, ExpressionURLEncoder } from '../../src/expression';
import { SimpleURLDecoder, SimpleURLEncoder } from '../../src/simple';

type Owner = {
    id: number,
    name: string,
};

type Run = {
    agent: string,
    status: string,
    attempts: number,
    createdAt: Date,
    owner: Owner,
};

describe('filters: string fields (filters.strings) round trip', () => {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<Run>({
        name: 'run',
        filters: { strings: ['agent'] },
        relations: { allowed: ['owner'] },
        schemaMapping: { owner: 'owner' },
    }));

    registry.add(defineSchema<Owner>({
        name: 'owner',
        filters: {
            allowed: ['name'],
            strings: ['name'],
        },
    }));

    describe('expression dialect', () => {
        const encoder = new ExpressionURLEncoder(registry);
        const decoder = new ExpressionURLDecoder(registry);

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

        it('should keep refusing a string that coerces without a declaration', () => {
            expect(() => encoder.encode(defineQuery({ filters: eq('agent', '007') })))
                .toThrowError(AdapterError);
            expect(() => encoder.encode(defineQuery({ filters: eq('attempts', '007') }), { schema: 'run' }))
                .toThrowError(AdapterError);
        });
    });

    describe('simple dialect', () => {
        const encoder = new SimpleURLEncoder(registry);
        const decoder = new SimpleURLDecoder(registry);

        it('should round trip an all-digit string of a string field', () => {
            const encoded = encoder.encode(defineQuery({ filters: eq('agent', '007') }), { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual('filter[agent]=007');

            const decoded = decoder.decode(encoded!, { schema: 'run' });

            expect(decoded!.filters.value).toEqual([
                new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            ]);
        });

        it('should refuse a null on a string field, which the wire reads as the text null', () => {
            expect(() => encoder.encode(defineQuery({ filters: eq('agent', null) }), { schema: 'run' }))
                .toThrowError(AdapterError);
            expect(() => encoder.encode(defineQuery({ filters: eq('owner.name', null) }), { schema: 'run' }))
                .toThrowError(AdapterError);
        });

        it('should keep encoding a null on an undeclared field', () => {
            const encoded = encoder.encode(defineQuery({ filters: eq('attempts', null) }), { schema: 'run' });

            expect(decodeURIComponent(encoded!)).toEqual('filter[attempts]=null');
        });
    });
});
