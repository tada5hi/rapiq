/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaRegistry, defineSchema } from '@rapiq/core';
import type { IFilter, IFilters, ObjectLiteral } from '@rapiq/core';
import { SimpleParser } from '../../../src';

const registry = new SchemaRegistry();

registry.add(defineSchema<ObjectLiteral>({
    name: 'run',
    types: { age: 'integer' },
    filters: { allowed: ['age', 'code'] },
}));

const parser = new SimpleParser(registry);

function leaves(input: IFilters) : unknown[] {
    return (input.value as IFilter[]).map((leaf) => [leaf.operator, leaf.field, leaf.value]);
}

describe('src/parameter/filters/module.ts (coerce)', () => {
    it('should coerce scalar-looking text by default', () => {
        const output = parser.parse({ filters: { name: '007' } });

        expect(leaves(output.filters)).toEqual([['eq', 'name', 7]]);
    });

    it('should keep operands as text with coerce: false', () => {
        const output = parser.parse({
            filters: {
                a: '007',
                b: 'true',
                c: '1e3',
                d: 7,
            },
        }, { coerce: false });

        expect(leaves(output.filters)).toEqual([
            ['eq', 'a', '007'],
            ['eq', 'b', 'true'],
            ['eq', 'c', '1e3'],
            ['eq', 'd', 7],
        ]);
    });

    it('should keep the null literal a null check', () => {
        const output = parser.parse({ filters: { a: 'null', b: '!null' } }, { coerce: false });

        expect(leaves(output.filters)).toEqual([
            ['eq', 'a', null],
            ['ne', 'b', null],
        ]);
    });

    it('should still read lists, operator markers and match text', () => {
        const output = parser.parse({
            filters: {
                a: '007,008',
                b: '!007,008',
                c: '>=007',
                d: '!007',
                e: '~007~',
            },
        }, { coerce: false });

        expect(leaves(output.filters)).toEqual([
            ['in', 'a', ['007', '008']],
            ['nin', 'b', ['007', '008']],
            ['gte', 'c', '007'],
            ['ne', 'd', '007'],
            ['contains', 'e', '007'],
        ]);
    });

    it('should cast a typed field as before and keep an untyped one as text', () => {
        const output = parser.parse(
            { filters: { age: '007', code: '007' } },
            { schema: 'run', coerce: false },
        );

        expect(leaves(output.filters)).toEqual([
            ['eq', 'age', 7],
            ['eq', 'code', '007'],
        ]);
    });

    it('should honor the option in parseAsync and the standalone filters parse', async () => {
        const query = await parser.parseAsync({ filters: { name: '007' } }, { coerce: false });

        expect(leaves(query.filters)).toEqual([['eq', 'name', '007']]);
        expect(leaves(parser.parseFilters({ name: '007' }, { coerce: false })))
            .toEqual([['eq', 'name', '007']]);
        expect(leaves(await parser.parseFiltersAsync({ name: '007' }, { coerce: false })))
            .toEqual([['eq', 'name', '007']]);
    });
});
