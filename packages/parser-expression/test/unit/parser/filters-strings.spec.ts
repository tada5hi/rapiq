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
import { ExpressionFiltersParser } from '../../../src';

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

describe('filters/expr-parser: string fields (filters.strings)', () => {
    let parser : ExpressionFiltersParser;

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

        parser = new ExpressionFiltersParser(registry);
    });

    const parse = (input: string) => parser.parse(input, { schema: 'run' });

    it('should coerce quoted values of undeclared fields', () => {
        expect(parse('eq(attempts,\'007\')').value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'attempts', 7)]);
        expect(parse('eq(attempts,\'null\')').value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'attempts', null)]);
    });

    it('should keep quoted values of a string field verbatim', () => {
        expect(parse('and(eq(agent,\'007\'),gte(createdAt,\'2026-01-01\'))')).toEqual(new Filters(FilterCompoundOperator.AND, [
            new Filter(FilterFieldOperator.EQUAL, 'agent', '007'),
            new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'createdAt', '2026-01-01'),
        ]));
        expect(parse('eq(agent,\'null\')').value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'agent', 'null')]);
        expect(parse('eq(agent,\'true\')').value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'agent', 'true')]);
        expect(parse('gt(agent,\'10\')').value).toEqual([new Filter(FilterFieldOperator.GREATER_THAN, 'agent', '10')]);
        expect(parse('in(agent,\'007\',\'null\')').value).toEqual([new Filter(FilterFieldOperator.IN, 'agent', ['007', 'null'])]);
        expect(parse('not(eq(agent,\'007\'))').value).toEqual([new Filter(FilterFieldOperator.NOT_EQUAL, 'agent', '007')]);
    });

    it('should keep the bare null literal null', () => {
        expect(parse('eq(agent,null)').value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'agent', null)]);
    });

    it('should honor the declaration of the schema owning a relation field', () => {
        expect(parse('eq(owner.name,\'007\')').value).toEqual([new Filter(FilterFieldOperator.EQUAL, 'owner.name', '007')]);
        expect(parse('elemMatch(owner,eq(name,\'007\'))').value).toEqual([new Filter(
            FilterFieldOperator.ELEM_MATCH,
            'owner',
            new Filter(FilterFieldOperator.EQUAL, 'name', '007'),
        )]);
    });
});
