/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    ITSELF,
    SchemaRegistry,
    defineSchema,
    eq,
    isFilter,
    not,
} from '@rapiq/core';
import type { IFilter, IFilters } from '@rapiq/core';
import { ExpressionFiltersParser, ExpressionParser } from '../../src';

function buildRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: { allowed: ['id', 'attributes.*'] },
        filters: { allowed: ['id', 'attributes.*'] },
        sorts: { allowed: ['id', 'attributes.*'] },
    }));
    registry.add(defineSchema({
        name: 'user_role',
        fields: { allowed: ['id'] },
        filters: { allowed: ['id'] },
        relations: { allowed: ['user'] },
        schemaMapping: { user: 'user' },
    }));
    registry.add(defineSchema({
        name: 'plain',
        filters: { allowed: ['id'] },
    }));

    return registry;
}

function leaves(input: IFilters | IFilter | undefined) : IFilter[] {
    if (!input) {
        return [];
    }

    if (isFilter(input)) {
        return [input];
    }

    return input.value.flatMap((child) => leaves(child as IFilters));
}

describe('wildcard allow-list entries (expression)', () => {
    it('resolves a dotted key below a wildcard prefix as one key', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        const output = parser.parse("and(eq(attributes.app.theme, 'dark'), eq(attributes.oidc:sub, 'x'), eq(id, '1'))", { schema: 'user', throwOnFailure: true });

        expect(leaves(output as IFilters).map((leaf) => leaf.field)).toEqual([
            'attributes.app.theme',
            'attributes.oidc:sub',
            'id',
        ]);
    });

    it('applies below a relation through schemaMapping', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        const output = parser.parse("eq(user.attributes.department, 'sales')", { schema: 'user_role', throwOnFailure: true });

        expect(leaves(output as IFilters).map((leaf) => leaf.field)).toEqual(['user.attributes.department']);
    });

    it('refuses a reserved key segment and a prefix without a wildcard entry', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        expect(() => parser.parse("eq(attributes.__proto__, 'x')", { schema: 'user', throwOnFailure: true }))
            .toThrow(expect.objectContaining({ code: ErrorCode.INPUT_REJECTED }));
        // an expression cannot be partially reinterpreted: the unknown key fails the parse.
        expect(() => parser.parse("eq(attributes.x, 'y')", { schema: 'plain' })).toThrow();
    });

    it('reads a key spelled like a keyword as that keyword (dialect caveat)', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        expect(() => parser.parse("eq(attributes.eq, 'x')", { schema: 'user', throwOnFailure: true })).toThrow();
    });

    it('parses wildcard fields and sorts in a whole query', () => {
        const parser = new ExpressionParser(buildRegistry());

        const query = parser.parse({
            fields: 'id,attributes.app.theme',
            sorts: '-attributes.app.theme',
        }, { schema: 'user' });

        expect(query.fields.value.map((field) => field.name)).toEqual(['id', 'attributes.app.theme']);
        expect(query.sorts.value.map((sort) => [sort.name, sort.operator])).toEqual([['attributes.app.theme', 'DESC']]);
    });

    it('judges a whole-prefix read under its wildcard entry, attaching a name suffix condition', () => {
        const registry = buildRegistry();

        registry.add(defineSchema({
            name: 'user',
            fields: {
                allowed: ['id', 'attributes.*'],
                validate: (name: string) => (name === 'attributes.*' ? not(eq(ITSELF, 'salary_band')) : true),
            },
        }), { force: true } as any);

        const parser = new ExpressionParser(registry);

        expect(parser.parse({ fields: 'id,attributes' }, { schema: 'user', throwOnFailure: true }).fields.value
            .map((field) => [field.name, field.nameSuffixCondition])).toEqual([['id', undefined], ['attributes', not(eq(ITSELF, 'salary_band'))]]);
        expect(new ExpressionParser(buildRegistry()).parse({ fields: 'id,attributes' }, { schema: 'user' }).fields.value
            .map((field) => [field.name, field.nameSuffixCondition])).toEqual([['id', undefined], ['attributes', undefined]]);
    });

    it('parses a key with a dash, a colon or a leading digit, refusing them in a column name', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        const output = parser.parse(
            "and(eq(attributes.app-theme, 'dark'), eq(attributes.2fa, 'true'))",
            { schema: 'user', throwOnFailure: true },
        );

        expect(leaves(output as IFilters).map((leaf) => leaf.field)).toEqual(['attributes.app-theme', 'attributes.2fa']);
        expect(() => parser.parse("eq(i:d, 'x')", { schema: 'user', throwOnFailure: true })).toThrow();
    });

    it('refuses an empty key segment and an array operator on the prefix', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        expect(() => parser.parse("eq(attributes.app., 'dark')", { schema: 'user', throwOnFailure: true })).toThrow();
        expect(() => parser.parse('eq(size(attributes), 2)', { schema: 'user', throwOnFailure: true })).toThrow();
    });

    it('hands the full key to the filters validate hook', () => {
        const seen : string[] = [];
        const registry = buildRegistry();

        registry.add(defineSchema({
            name: 'user',
            filters: {
                allowed: ['id', 'attributes.*'],
                validate: (leaf) => {
                    seen.push(leaf.field);

                    return leaf.field === 'attributes.secret' ? undefined : leaf;
                },
            },
        }), { force: true } as any);

        const output = new ExpressionFiltersParser(registry).parse(
            "and(eq(attributes.app.theme, 'dark'), eq(attributes.secret, 'x'))",
            { schema: 'user' },
        );

        expect(seen).toEqual(['attributes.app.theme', 'attributes.secret']);
        expect(leaves(output as IFilters).map((leaf) => leaf.field)).toEqual(['attributes.app.theme']);
    });

    describe('mapping', () => {
        function buildMappedRegistry() : SchemaRegistry {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                fields: { allowed: ['id', 'attributes.*'], mapping: { custom: 'attributes.app' } },
                filters: {
                    allowed: ['id', 'title', 'attributes.*'],
                    mapping: {
                        custom: 'attributes.app',
                        theme: 'title',
                        dept: 'attributes.department',
                    },
                },
            }));
            registry.add(defineSchema({
                name: 'app',
                fields: { allowed: ['salary'] },
                filters: { allowed: ['salary'] },
            }));

            return registry;
        }

        it('resolves a fieldset alias landing below a wildcard prefix', () => {
            const query = new ExpressionParser(buildMappedRegistry()).parse({ fields: { custom: ['salary'] } }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toEqual(['attributes.app.salary']);
        });

        it('resolves filter aliases landing below a wildcard prefix, keeping a key below it literal', () => {
            const output = new ExpressionFiltersParser(buildMappedRegistry()).parse(
                "and(eq(attributes.app.theme, 'dark'), eq(theme, 'x'), eq(custom.theme, 'y'), eq(dept, 'sales'))",
                { schema: 'user' },
            );

            expect(leaves(output as IFilters).map((leaf) => leaf.field)).toEqual([
                'attributes.app.theme',
                'title',
                'attributes.app.theme',
                'attributes.department',
            ]);
        });
    });
});
