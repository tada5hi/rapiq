/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Filter,
    FilterCompoundOperator,
    FilterFieldOperator,
    Filters,
    SchemaRegistry,
    defineSchema,
} from '@rapiq/core';
import { SimpleFiltersParser } from '../../../src';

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

describe('filters: string fields (filters.strings)', () => {
    let parser : SimpleFiltersParser;

    beforeAll(() => {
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

        parser = new SimpleFiltersParser(registry);
    });

    const parse = (input: Record<string, unknown>) => parser.parse(input, { schema: 'run' });

    it('should keep an all-digit value a string', () => {
        expect(parse({ agent: '007' })).toEqual(new Filters(FilterCompoundOperator.AND, [
            new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
        ]));
    });

    it('should keep null, true and false literals strings', () => {
        expect(parse({ agent: 'null' }).value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'agent', 'null')]);
        expect(parse({ agent: 'true' }).value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'agent', 'true')]);
        expect(parse({ agent: '!false' }).value).toEqual([new Filter(FilterFieldOperator.NOT_EQUAL, 'agent', 'false')]);
    });

    it('should keep comparison and membership values strings', () => {
        expect(parse({ agent: '>=10' }).value).toEqual([new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'agent', '10')]);
        expect(parse({ agent: '007,null' }).value).toEqual([new Filter(FilterFieldOperator.IN, 'agent', ['007', 'null'])]);
        expect(parse({ agent: '!007,8' }).value).toEqual([new Filter(FilterFieldOperator.NOT_IN, 'agent', ['007', '8'])]);
    });

    it('should stringify typed input values', () => {
        expect(parse({ agent: 7 }).value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'agent', '7')]);
        expect(parse({ agent: [7, true] }).value).toEqual([new Filter(FilterFieldOperator.IN, 'agent', ['7', 'true'])]);
    });

    it('should keep coercing undeclared fields', () => {
        expect(parse({ attempts: '007' }).value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'attempts', 7)]);
        expect(parse({ status: 'null' }).value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'status', null)]);
    });

    it('should honor the declaration of the schema owning a relation field', () => {
        expect(parse({ 'owner.name': '007' }).value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'owner.name', '007')]);
        expect(parse({ owner: { name: '007' } }).value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'owner.name', '007')]);
    });
});
