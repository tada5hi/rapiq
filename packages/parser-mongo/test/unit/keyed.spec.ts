/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    FilterFieldOperator,
    SchemaRegistry,
    defineSchema,
    isFilter,
} from '@rapiq/core';
import type { IFilter, IFilters } from '@rapiq/core';
import { MongoFiltersParser, MongoParser } from '../../src';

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

describe('mongo keyed relations', () => {
    it('parses a dotted key below a keyed relation into one field', () => {
        const parser = new MongoFiltersParser(buildRegistry());

        const output = parser.parse({ 'attributes.app.theme': 'dark' }, { schema: 'user' });

        expect(leaves(output).map((leaf) => [leaf.field, leaf.operator, leaf.value])).toEqual([
            ['attributes.app.theme', FilterFieldOperator.EQUAL, 'dark'],
        ]);
    });

    it('parses two keys of the keyed relation at once', () => {
        const parser = new MongoFiltersParser(buildRegistry());

        const output = parser.parse(
            { 'attributes.department': 'sales', 'attributes.app.theme': 'dark' },
            { schema: 'user' },
        );

        expect(leaves(output).map((leaf) => leaf.field)).toEqual([
            'attributes.department',
            'attributes.app.theme',
        ]);
    });

    it('hands the full key to the parent filters validate hook', () => {
        const validate = vi.fn((leaf: IFilter) => (leaf.field === 'attributes.secret' ? undefined : leaf));
        const parser = new MongoFiltersParser(buildRegistry({ filters: validate }));

        const output = parser.parse(
            { 'attributes.app.theme': 'dark', 'attributes.secret': 'x' },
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
        const parser = new MongoParser(buildRegistry({ relations: validate }));

        const query = parser.parse(
            { filters: { 'attributes.app.theme': 'dark', name: 'x' } },
            { schema: 'user' },
        );

        expect(validate).toHaveBeenCalledWith('attributes', undefined, expect.anything());
        expect(leaves(query.filters).map((leaf) => leaf.field)).toEqual(['name']);
    });

    it('refuses an empty key below a keyed relation', () => {
        const parser = new MongoFiltersParser(buildRegistry());

        expect(() => parser.parse({ 'attributes.app.': 'dark' }, { schema: 'user', throwOnFailure: true }))
            .toThrow();
    });

    it('refuses a reserved property name below a keyed relation', () => {
        const parser = new MongoFiltersParser(buildRegistry());

        for (const input of [{ 'attributes.__proto__': 'x' }, { 'attributes.a.constructor': 'x' }]) {
            expect(() => parser.parse(input, { schema: 'user', throwOnFailure: true })).toThrow();
            expect(leaves(parser.parse(input, { schema: 'user' }))).toEqual([]);
        }
    });

    it('refuses an array operator on the keyed relation', () => {
        const parser = new MongoFiltersParser(buildRegistry({}, ['id', 'name', 'attributes']));

        expect(() => parser.parse({ attributes: { $size: 2 } }, { schema: 'user', throwOnFailure: true }))
            .toThrow();
    });

    it('drops a sort by a keyed value', () => {
        const parser = new MongoParser(buildRegistry());

        const query = parser.parse({ sorts: 'attributes.department' }, { schema: 'user' });

        expect(query.sorts.value).toEqual([]);
    });

    it('refuses an include below a keyed relation and keeps the keyed include', () => {
        const parser = new MongoParser(buildRegistry());

        const query = parser.parse({ relations: ['attributes', 'attributes.department'] }, { schema: 'user' });

        expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
    });

    it('keeps a non-keyed relation path unchanged', () => {
        const parser = new MongoFiltersParser(buildRegistry());

        const output = parser.parse({ 'realm.name': 'x' }, { schema: 'user' });

        expect(leaves(output).map((leaf) => leaf.field)).toEqual(['realm.name']);
    });

    it('parses keyed fields with a dotted key and implies the include', () => {
        const parser = new MongoParser(buildRegistry());

        const query = parser.parse({ fields: { attributes: 'department,app.theme' } }, { schema: 'user' });

        expect(query.fields.value.map((field) => field.name)).toEqual([
            'id',
            'name',
            'attributes.department',
            'attributes.app.theme',
        ]);
        expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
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
        const parser = new MongoParser(buildHookRegistry());

        expect(fieldsOf(parser.parse({
            filters: {
                'attributes.salary': '1', 
                'attributes.department': 'sales', 
                name: 'x', 
            }, 
        }, { schema: 'user' }).filters))
            .toEqual(['attributes.department', 'name']);
        expect(fieldsOf((await parser.parseAsync({
            filters: {
                'attributes.salary': '1', 
                'attributes.department': 'sales', 
                name: 'x', 
            }, 
        }, { schema: 'user' })).filters))
            .toEqual(['attributes.department', 'name']);
    });
});
