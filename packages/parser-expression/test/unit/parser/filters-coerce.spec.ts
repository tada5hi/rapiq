/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaRegistry, defineSchema } from '@rapiq/core';
import type { IFilter, IFilters, ObjectLiteral } from '@rapiq/core';
import { ExpressionParser } from '../../../src';

const registry = new SchemaRegistry();

registry.add(defineSchema<ObjectLiteral>({
    name: 'run',
    types: { age: 'integer' },
    filters: { allowed: ['age', 'code'] },
}));

const parser = new ExpressionParser(registry);

function leaves(input: IFilters) : unknown[] {
    return (input.value as IFilter[]).map((leaf) => [leaf.operator, leaf.field, leaf.value]);
}

describe('src/parameter/filters/module.ts (coerce)', () => {
    it('should coerce scalar-looking text by default', () => {
        const output = parser.parse({ filters: 'eq(name,\'007\')' });

        expect(leaves(output.filters)).toEqual([['eq', 'name', 7]]);
    });

    it('should keep quoted operands as written with coerce: false', () => {
        const output = parser.parse(
            { filters: 'and(eq(a,\'007\'),gte(b,\'1e3\'),eq(c,\'null\'),eq(d,\' John \'),in(e,\'007\',\'true\'))' },
            { coerce: false },
        );

        expect(leaves(output.filters)).toEqual([
            ['eq', 'a', '007'],
            ['gte', 'b', '1e3'],
            ['eq', 'c', 'null'],
            ['eq', 'd', ' John '],
            ['in', 'e', ['007', 'true']],
        ]);
    });

    it('should keep the bare null token a null check', () => {
        const output = parser.parse({ filters: 'and(eq(a,null),in(b,\'007\',null))' }, { coerce: false });

        expect(leaves(output.filters)).toEqual([
            ['eq', 'a', null],
            ['in', 'b', ['007', null]],
        ]);
    });

    it('should still read the size operand as a number', () => {
        const output = parser.parse({ filters: 'size(tags,\'2\')' }, { coerce: false });

        expect(leaves(output.filters)).toEqual([['size', 'tags', 2]]);
    });

    it('should cast a typed field as before and keep an untyped one as text', () => {
        const output = parser.parse(
            { filters: 'and(eq(age,\'007\'),eq(code,\'007\'))' },
            { schema: 'run', coerce: false },
        );

        expect(leaves(output.filters)).toEqual([
            ['eq', 'age', 7],
            ['eq', 'code', '007'],
        ]);
    });

    it('should honor the option in parseAsync and the standalone filters parse', async () => {
        const query = await parser.parseAsync({ filters: 'eq(name,\'007\')' }, { coerce: false });

        expect(leaves(query.filters)).toEqual([['eq', 'name', '007']]);
        expect(leaves(parser.parseFilters('eq(name,\'007\')', { coerce: false })))
            .toEqual([['eq', 'name', '007']]);
        expect(leaves(await parser.parseFiltersAsync('eq(name,\'007\')', { coerce: false })))
            .toEqual([['eq', 'name', '007']]);

        // the option does not outlive its parse.
        expect(leaves(parser.parseFilters('eq(name,\'007\')'))).toEqual([['eq', 'name', 7]]);
    });
});
