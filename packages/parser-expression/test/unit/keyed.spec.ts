/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    FilterFieldOperator,
    SchemaRegistry,
    defineSchema,
    isFilter,
} from '@rapiq/core';
import type { IFilter, IFilters } from '@rapiq/core';
import { ExpressionFiltersParser, ExpressionParser } from '../../src';

type Hooks = {
    filters?: (leaf: IFilter) => IFilter | undefined,
    relations?: (name: string) => boolean,
};

function buildRegistry(hooks: Hooks = {}, filtersAllowed: string[] = ['id', 'name']) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: { allowed: ['id', 'name'] },
        filters: {
            allowed: filtersAllowed,
            ...(hooks.filters ? { validate: hooks.filters } : {}),
        },
        sorts: { allowed: ['id'] },
        relations: {
            allowed: ['realm', 'attributes'],
            keyed: ['attributes'],
            ...(hooks.relations ? { validate: hooks.relations } : {}),
        },
    }));
    registry.add(defineSchema({
        name: 'realm',
        filters: { allowed: ['id', 'name'] },
    }));

    return registry;
}

function buildNestedRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: { allowed: ['id', 'name'] },
        filters: { allowed: ['id', 'name'] },
        relations: { allowed: ['attributes'], keyed: ['attributes'] },
        schemaMapping: { attributes: 'user_attribute' },
    }));
    registry.add(defineSchema({
        name: 'user_attribute',
        fields: { allowed: ['name', 'value'] },
        filters: { allowed: ['name', 'value'] },
    }));
    registry.add(defineSchema({
        name: 'user_role',
        fields: { allowed: ['id'] },
        filters: { allowed: ['id'] },
        relations: { allowed: ['user', 'user.attributes'] },
        schemaMapping: { user: 'user' },
    }));

    return registry;
}

function issueCodes(fn: () => unknown) : string[] {
    try {
        fn();
    } catch (e) {
        return ((e as { issues?: Array<{ code: string }> }).issues ?? []).map((issue) => issue.code);
    }

    return [];
}

function leaves(input: IFilters | undefined) : IFilter[] {
    const output : IFilter[] = [];
    const walk = (node: IFilters) => {
        for (const child of node.value) {
            if (isFilter(child)) {
                output.push(child);
            } else {
                walk(child as IFilters);
            }
        }
    };

    if (input) {
        walk(input);
    }

    return output;
}

function buildMappedRegistry(appFilters?: (leaf: IFilter) => IFilter | undefined) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: { allowed: ['id', 'name'], mapping: { custom: 'attributes.app' } },
        filters: {
            allowed: ['id', 'title'],
            mapping: {
                custom: 'attributes.app',
                theme: 'title',
                dept: 'attributes.department',
            },
        },
        relations: { allowed: ['attributes'], keyed: ['attributes'] },
    }));
    registry.add(defineSchema({
        name: 'app',
        fields: { allowed: ['salary'] },
        filters: {
            allowed: ['salary'],
            ...(appFilters ? { validate: appFilters } : {}),
        },
    }));

    return registry;
}

describe('expression keyed relations', () => {
    it('parses a dotted key below a keyed relation into one field', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        const output = parser.parse("eq(attributes.app.theme, 'dark')", { schema: 'user' });

        expect(leaves(output).map((leaf) => [leaf.field, leaf.operator, leaf.value])).toEqual([
            ['attributes.app.theme', FilterFieldOperator.EQUAL, 'dark'],
        ]);
    });

    it('parses two keys of the keyed relation at once', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        const output = parser.parse(
            "and(eq(attributes.department, 'sales'), eq(attributes.app.theme, 'dark'))",
            { schema: 'user' },
        );

        expect(leaves(output).map((leaf) => leaf.field)).toEqual([
            'attributes.department',
            'attributes.app.theme',
        ]);
    });

    it('hands the full key to the parent filters validate hook', () => {
        const validate = vi.fn((leaf: IFilter) => (leaf.field === 'attributes.secret' ? undefined : leaf));
        const parser = new ExpressionFiltersParser(buildRegistry({ filters: validate }));

        const output = parser.parse(
            "and(eq(attributes.app.theme, 'dark'), eq(attributes.secret, 'x'))",
            { schema: 'user' },
        );

        expect(validate.mock.calls.map(([leaf]) => leaf.field)).toEqual([
            'attributes.app.theme',
            'attributes.secret',
        ]);
        expect(leaves(output).map((leaf) => leaf.field)).toEqual(['attributes.app.theme']);
    });

    it('drops a keyed filter when the relations hook rejects the keyed relation', () => {
        const validate = vi.fn((name: string) => name !== 'attributes');
        const parser = new ExpressionParser(buildRegistry({ relations: validate }));

        const query = parser.parse(
            { filters: "and(eq(attributes.app.theme, 'dark'), eq(name, 'x'))" },
            { schema: 'user' },
        );

        expect(validate).toHaveBeenCalledWith('attributes', undefined, expect.anything());
        expect(leaves(query.filters).map((leaf) => leaf.field)).toEqual(['name']);
    });

    it('refuses an empty key below a keyed relation', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        expect(() => parser.parse("eq(attributes.app., 'dark')", { schema: 'user', throwOnFailure: true }))
            .toThrow();
    });

    it('refuses a reserved property name below a keyed relation', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        for (const input of ["eq(attributes.__proto__, 'x')", "eq(attributes.a.constructor, 'x')"]) {
            expect(() => parser.parse(input, { schema: 'user', throwOnFailure: true })).toThrow();
            // the expression dialect resolves keys under a forced throwing policy.
            expect(() => parser.parse(input, { schema: 'user' })).toThrow();
        }
    });

    it('refuses an array operator on the keyed relation', () => {
        const parser = new ExpressionFiltersParser(buildRegistry({}, ['id', 'name', 'attributes']));

        expect(() => parser.parse('eq(size(attributes), 2)', { schema: 'user', throwOnFailure: true }))
            .toThrow();
    });

    it('drops a sort by a keyed value', () => {
        const parser = new ExpressionParser(buildRegistry());

        const query = parser.parse({ sorts: 'attributes.department' }, { schema: 'user' });

        expect(query.sorts.value).toEqual([]);
    });

    it('refuses an include below a keyed relation and keeps the keyed include', () => {
        const parser = new ExpressionParser(buildRegistry());

        const query = parser.parse({ relations: ['attributes', 'attributes.department'] }, { schema: 'user' });

        expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
    });

    it('keeps a non-keyed relation path unchanged', () => {
        const parser = new ExpressionFiltersParser(buildRegistry());

        const output = parser.parse("eq(realm.name, 'x')", { schema: 'user' });

        expect(leaves(output).map((leaf) => leaf.field)).toEqual(['realm.name']);
    });

    it('parses keyed fields with a dotted key and implies the include', () => {
        const parser = new ExpressionParser(buildRegistry());

        const query = parser.parse({ fields: { attributes: 'department,app.theme' } }, { schema: 'user' });

        expect(query.fields.value.map((field) => field.name)).toEqual([
            'id',
            'name',
            'attributes.department',
            'attributes.app.theme',
        ]);
        expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
    });

    describe('non-root position', () => {
        it('drops the include of a keyed relation reached from another root', () => {
            const parser = new ExpressionParser(buildNestedRegistry());

            const query = parser.parse({ relations: ['user.attributes'] }, { schema: 'user_role' });

            expect(query.relations.value.map((relation) => relation.name)).toEqual(['user']);
        });

        it('refuses filters through a keyed relation reached from another root', () => {
            const parser = new ExpressionParser(buildNestedRegistry());

            expect(issueCodes(() => parser.parse({
                relations: ['user'],
                filters: "and(eq(user.attributes.name, 'salary'), eq(id, '1'))",
            }, { schema: 'user_role' }))).toEqual([ErrorCode.KEY_PATH_NOT_ALLOWED]);
        });

        it('refuses an array operator on a keyed relation reached from another root', () => {
            const parser = new ExpressionFiltersParser(buildNestedRegistry());

            expect(issueCodes(() => parser.parse(
                "elemMatch(user.attributes, eq(name, 'salary'))",
                { schema: 'user_role', throwOnFailure: true },
            ))).toEqual([ErrorCode.KEY_PATH_NOT_ALLOWED]);
        });

        it('refuses a filter through the nested keyed relation under a throwing policy', () => {
            const parser = new ExpressionFiltersParser(buildNestedRegistry());

            expect(issueCodes(() => parser.parse(
                "eq(user.attributes.value, '100')",
                { schema: 'user_role', throwOnFailure: true },
            ))).toEqual([ErrorCode.KEY_PATH_NOT_ALLOWED]);
        });
    });

    it('drops the keyed relation name as a bare sort key', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            relations: { allowed: ['attributes'], keyed: ['attributes'] },
        }));

        const parser = new ExpressionParser(registry);

        const query = parser.parse({ sorts: ['attributes', 'id'] }, { schema: 'user' });

        expect(query.sorts.value.map((sort) => sort.name)).toEqual(['id']);
    });

    describe('mapping', () => {
        it('resolves a mapped fieldset to keys of the keyed relation', () => {
            const parser = new ExpressionParser(buildMappedRegistry());

            const query = parser.parse({ fields: { custom: ['salary'] } }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)
                .filter((name) => name.startsWith('attributes.'))).toEqual(['attributes.app.salary']);
            expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
        });

        it('resolves a mapped filter key as a keyed key, never through a registered schema', () => {
            const validate = vi.fn((leaf: IFilter) => leaf);
            const parser = new ExpressionFiltersParser(buildMappedRegistry(validate));

            const output = parser.parse("eq(custom.salary, '100')", { schema: 'user' });

            expect(leaves(output).map((leaf) => leaf.field)).toEqual(['attributes.app.salary']);
            expect(validate).not.toHaveBeenCalled();
        });

        it('keeps the keyed suffix literal while aliasing a root field', () => {
            const parser = new ExpressionFiltersParser(buildMappedRegistry());

            const output = parser.parse(
                "and(eq(attributes.app.theme, 'dark'), eq(theme, 'x'), eq(custom.theme, 'y'))",
                { schema: 'user' },
            );

            expect(leaves(output).map((leaf) => leaf.field)).toEqual([
                'attributes.app.theme',
                'title',
                'attributes.app.theme',
            ]);
        });

        it('resolves an alias whose target points into the keyed relation', () => {
            const parser = new ExpressionFiltersParser(buildMappedRegistry());

            const output = parser.parse("eq(dept, 'sales')", { schema: 'user' });

            expect(leaves(output).map((leaf) => [leaf.field, leaf.value])).toEqual([
                ['attributes.department', 'sales'],
            ]);
        });
    });
});

describe('keyed filter keys and the parent fields hook', () => {
    function buildHookRegistry() : SchemaRegistry {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            fields: {
                validateMany: (names: string[]) => Object.fromEntries(
                    names.map((name) => [name, name !== 'attributes.salary']),
                ),
            },
            filters: { allowed: ['id', 'name'] },
            relations: { allowed: ['attributes'], keyed: ['attributes'] },
        }));

        return registry;
    }

    function fieldsOf(input: unknown) : string[] {
        const output : string[] = [];
        const walk = (node: any) => {
            if (isFilter(node)) {
                output.push(node.field);
            } else if (node && Array.isArray(node.value)) {
                node.value.forEach(walk);
            }
        };

        walk(input);

        return output;
    }

    it('drops a filter on a key the parent fields hook hides', async () => {
        const parser = new ExpressionParser(buildHookRegistry());

        expect(fieldsOf(parser.parse({ filters: "and(eq(attributes.salary,'1'),eq(attributes.department,'sales'),eq(name,'x'))" }, { schema: 'user' }).filters))
            .toEqual(['attributes.department', 'name']);
        expect(fieldsOf((await parser.parseAsync({ filters: "and(eq(attributes.salary,'1'),eq(attributes.department,'sales'),eq(name,'x'))" }, { schema: 'user' })).filters))
            .toEqual(['attributes.department', 'name']);
    });
});
