/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    FieldOperator,
    FilterFieldOperator,
    MAX_TRAVERSAL_DEPTH,
    Parameter,
    SchemaRegistry,
    defineQuery,
    defineSchema,
    isFilter,
    mergeQueries,
} from '@rapiq/core';
import type { IFilter, IFilters } from '@rapiq/core';
import { SimpleFieldsParser, SimpleFiltersParser, SimpleParser } from '../../src';

type Hooks = {
    fields?: (names: string[]) => Record<string, boolean>,
    relations?: (name: string) => boolean,
    relationsAllowed?: string[],
};

function buildRegistry(hooks: Hooks = {}) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: {
            allowed: ['id', 'name'],
            ...(hooks.fields ? { validateMany: hooks.fields } : {}),
        },
        filters: { allowed: ['id', 'name'] },
        sorts: { allowed: ['id'] },
        relations: {
            allowed: hooks.relationsAllowed ?? ['realm', 'attributes'],
            keyValue: ['attributes'],
            ...(hooks.relations ? { validate: hooks.relations } : {}),
        },
    }));
    registry.add(defineSchema({
        name: 'realm',
        fields: { allowed: ['id', 'name'] },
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
        relations: { allowed: ['attributes'], keyValue: ['attributes'] },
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

function buildMappedRegistry(
    appFilters?: (leaf: IFilter) => IFilter | undefined,
    validateMany?: (names: string[]) => Record<string, boolean>,
) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: {
            allowed: ['id', 'name'],
            mapping: { custom: 'attributes.app' },
            ...(validateMany ? { validateMany } : {}),
        },
        filters: {
            allowed: ['id', 'title'],
            mapping: {
                custom: 'attributes.app',
                theme: 'title',
                dept: 'attributes.department',
            },
        },
        relations: { allowed: ['attributes'], keyValue: ['attributes'] },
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

describe('simple key-value relations', () => {
    describe('fields', () => {
        it('rejoins dotted keys and implies the include', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({ fields: { attributes: 'department,app.theme' } }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toEqual([
                'id',
                'name',
                'attributes.department',
                'attributes.app.theme',
            ]);
            expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
        });

        it('parses keys with a dash, a colon or a leading digit and keeps their operator', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            const output = parser.parse({ attributes: 'app-theme,-oidc:sub,+2fa' }, { schema: 'user', throwOnFailure: true });

            expect(output.value
                .filter((element) => element.name.startsWith('attributes.'))
                .map((element) => [element.name, element.operator])).toEqual([
                ['attributes.app-theme', undefined],
                ['attributes.oidc:sub', FieldOperator.EXCLUDE],
                ['attributes.2fa', FieldOperator.INCLUDE],
            ]);
        });

        it('implies the include on the async path', async () => {
            const parser = new SimpleParser(buildRegistry());

            const query = await parser.parseAsync({ fields: { attributes: 'app.theme' } }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toContain('attributes.app.theme');
            expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
        });

        it('implies the include next to an explicit include of another relation', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({
                fields: { attributes: 'department' },
                relations: ['realm'],
            }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toContain('attributes.department');
            expect(query.relations.value.map((relation) => relation.name)).toEqual(['realm', 'attributes']);
        });

        it('keeps the include operator of a dotted key', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            const output = parser.parse({ attributes: '+app.theme' }, { schema: 'user' });

            const field = output.value.find((element) => element.name === 'attributes.app.theme');

            expect(field?.operator).toEqual(FieldOperator.INCLUDE);
        });

        it('keeps the operator of a key below a dotted group (encoder wire form)', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            const output = parser.parse({ 'attributes.app': ['-theme', '+mode', 'size'] }, { schema: 'user', throwOnFailure: true });

            expect(output.value
                .filter((element) => element.name.startsWith('attributes.'))
                .map((element) => [element.name, element.operator])).toEqual([
                ['attributes.app.theme', FieldOperator.EXCLUDE],
                ['attributes.app.mode', FieldOperator.INCLUDE],
                ['attributes.app.size', undefined],
            ]);
        });

        it('hands the full keys to the parent validateMany at the root position', () => {
            const validateMany = vi.fn((names: string[], _context?: unknown, _position?: unknown) => Object.fromEntries(
                names.map((name) => [name, name !== 'attributes.salary']),
            ));
            const parser = new SimpleParser(buildRegistry({ fields: validateMany }));

            const query = parser.parse(
                { fields: { attributes: 'department,app.theme,salary' } },
                { schema: 'user' },
            );

            // one batch: the keys belong to the parent record, so they share
            // it with the root's implicit projection (#1017).
            expect(validateMany).toHaveBeenCalledTimes(1);

            const [names, context, position] = validateMany.mock.calls[0]!;

            // the key path grouping reorders the keys of one group.
            expect([...names].sort()).toEqual([
                'attributes.app.theme',
                'attributes.department',
                'attributes.salary',
                'id',
                'name',
            ]);
            expect(context).toBeUndefined();
            expect(position).toEqual({
                parameter: Parameter.FIELDS,
                path: '',
                schema: 'user',
            });
            expect(query.fields.value.map((field) => field.name)).toEqual([
                'id',
                'name',
                'attributes.department',
                'attributes.app.theme',
            ]);
        });

        it('implies no include when the hook strips every requested key', () => {
            const validateMany = vi.fn((names: string[]) => Object.fromEntries(
                names.map((name) => [name, name !== 'attributes.salary']),
            ));
            const parser = new SimpleParser(buildRegistry({ fields: validateMany }));

            const query = parser.parse({ fields: { attributes: 'salary' } }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).not.toContain('attributes.salary');
            expect(query.relations.value).toEqual([]);
        });

        it('never fails closed on the keys of a key-value relation the hook empties', () => {
            const parser = new SimpleParser(buildRegistry({
                fields: (names) => Object.fromEntries(names.map((name) => [
                    name,
                    name !== 'attributes.salary' && name !== 'attributes.department',
                ])),
            }));

            // a dotted key is no projection level of its own: rejecting
            // `department` empties no level while `app.theme` survives.
            const kept = parser.parse({ fields: { attributes: 'department,app.theme' } }, { schema: 'user' });

            expect(kept.fields.value.map((field) => field.name)).toEqual(['id', 'name', 'attributes.app.theme']);

            // every named key rejected next to an include: the whole map is
            // read through the bound gate, which keeps the denied keys out.
            const query = parser.parse({
                relations: ['attributes'],
                fields: { attributes: 'salary,department' },
            }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toEqual(['id', 'name']);

            const gate = query.relations.value[0]!.keyValueGate as (keys: string[]) => string[];

            expect(gate(['attributes.salary', 'attributes.department', 'attributes.location']))
                .toEqual(['attributes.location']);

            // a throwing policy still refuses a requested key it rejects.
            expect(issueCodes(() => parser.parse(
                { fields: { attributes: 'salary' } },
                { schema: 'user', throwOnFailure: true },
            ))).toEqual([ErrorCode.KEY_VALIDATE_REJECTED]);
        });

        it('drops the key-value fields when the relations hook rejects the relation', () => {
            const validate = vi.fn((name: string) => name !== 'attributes');
            const parser = new SimpleParser(buildRegistry({ relations: validate }));

            const query = parser.parse({ fields: { attributes: 'department' } }, { schema: 'user' });

            expect(validate).toHaveBeenCalledWith('attributes', undefined, expect.anything());
            expect(query.fields.value.map((field) => field.name)).toEqual(['id', 'name']);
            expect(query.relations.value).toEqual([]);
        });

        it('drops the key-value fields when the relation is not allowed', () => {
            const parser = new SimpleParser(buildRegistry({ relationsAllowed: ['realm'] }));

            const query = parser.parse({ fields: { attributes: 'department' } }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toEqual(['id', 'name']);
            expect(query.relations.value).toEqual([]);
        });

        it('keeps the whole map on the fallback path (include without fields)', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({ relations: ['attributes'] }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toEqual(['id', 'name']);
            expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
        });

        it('keeps the whole map for a root fieldset next to the include', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({ fields: 'id', relations: ['attributes'] }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toEqual(['id']);
            expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
        });

        it('refuses a reserved key name', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            expect(() => parser.parse({ attributes: 'a.constructor' }, { schema: 'user', throwOnFailure: true }))
                .toThrow();
        });

        it('implies the include for an exclusion-only key-value fieldset', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({ fields: { attributes: '-salary' } }, { schema: 'user' });

            const field = query.fields.value.find((element) => element.name === 'attributes.salary');

            expect(field?.operator).toEqual(FieldOperator.EXCLUDE);
            expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
        });

        it('keeps ordinary nested relation fields unchanged', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({ fields: { realm: 'name' }, relations: ['realm'] }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toEqual(['id', 'name', 'realm.name']);
            expect(query.relations.value.map((relation) => relation.name)).toEqual(['realm']);
        });
    });

    describe('filters', () => {
        it('parses a dotted key below a key-value relation', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            const output = parser.parse({ 'attributes.app.theme': 'dark' }, { schema: 'user' });

            expect(leaves(output).map((leaf) => [leaf.field, leaf.operator, leaf.value])).toEqual([
                ['attributes.app.theme', FilterFieldOperator.EQUAL, 'dark'],
            ]);
        });

        it('parses a key with a dash, a colon or a leading digit', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            const output = parser.parse({
                'attributes.x-request-id': 'r1',
                'attributes.oidc:sub': 's1',
                'attributes.2fa': 'true',
            }, { schema: 'user' });

            expect(leaves(output).map((leaf) => leaf.field)).toEqual([
                'attributes.x-request-id',
                'attributes.oidc:sub',
                'attributes.2fa',
            ]);
        });

        it('parses a nested object below a key-value relation', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            const output = parser.parse({ attributes: { department: 'sales' } }, { schema: 'user' });

            expect(leaves(output).map((leaf) => [leaf.field, leaf.value])).toEqual([
                ['attributes.department', 'sales'],
            ]);
        });

        it('parses an in filter on a nested key-value key', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            const output = parser.parse({ attributes: { department: ['a', 'b'] } }, { schema: 'user' });

            expect(leaves(output).map((leaf) => [leaf.field, leaf.operator, leaf.value])).toEqual([
                ['attributes.department', FilterFieldOperator.IN, ['a', 'b']],
            ]);
        });

        it('refuses a key-value key longer than the traversal depth cap', () => {
            const parser = new SimpleFiltersParser(buildRegistry());
            const key = `attributes.${new Array(MAX_TRAVERSAL_DEPTH + 8).fill('a').join('.')}`;

            expect(() => parser.parse({ [key]: 'x' }, { schema: 'user', throwOnFailure: true })).toThrow();
            // the depth refusal is a hard failure, not a drop.
            expect(() => parser.parse({ [key]: 'x' }, { schema: 'user' })).toThrow();
        });

        it('parses two key-value filters at once', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            const output = parser.parse({ attributes: { department: 'sales', app: { theme: '!dark' } } }, { schema: 'user' });

            expect(leaves(output).map((leaf) => [leaf.field, leaf.operator, leaf.value])).toEqual([
                ['attributes.department', FilterFieldOperator.EQUAL, 'sales'],
                ['attributes.app.theme', FilterFieldOperator.NOT_EQUAL, 'dark'],
            ]);
        });

        it('drops a key-value filter when the relations hook rejects the relation', () => {
            const validate = vi.fn((name: string) => name !== 'attributes');
            const parser = new SimpleParser(buildRegistry({ relations: validate }));

            const query = parser.parse(
                { filters: { 'attributes.department': 'sales', name: 'x' } },
                { schema: 'user' },
            );

            expect(leaves(query.filters).map((leaf) => leaf.field)).toEqual(['name']);
        });

        it('refuses a reserved key name', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            expect(() => parser.parse({ attributes: { a: { prototype: 'x' } } }, { schema: 'user', throwOnFailure: true }))
                .toThrow();
        });

        it('keeps an ordinary relation path unchanged', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            const output = parser.parse({ realm: { name: 'x' } }, { schema: 'user' });

            expect(leaves(output).map((leaf) => leaf.field)).toEqual(['realm.name']);
        });
    });

    describe('relations and sorts', () => {
        it('refuses an include below a key-value relation and keeps the key-value include', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({ relations: ['attributes', 'attributes.x'] }, { schema: 'user' });

            expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
        });

        it('drops a sort by a key-value entry', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({ sorts: ['attributes.x', 'id'] }, { schema: 'user' });

            expect(query.sorts.value.map((sort) => sort.name)).toEqual(['id']);
        });

        it('refuses a sort by a key-value entry under a throwing policy', () => {
            const parser = new SimpleParser(buildRegistry());

            expect(() => parser.parse({ sorts: 'attributes.x' }, { schema: 'user', throwOnFailure: true }))
                .toThrow();
        });

        it('drops the key-value relation name as a bare sort key', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            const parser = new SimpleParser(registry);

            const query = parser.parse({ sorts: ['attributes', 'id'] }, { schema: 'user' });

            expect(query.sorts.value.map((sort) => sort.name)).toEqual(['id']);
            expect(issueCodes(() => parser.parse({ sorts: 'attributes' }, { schema: 'user', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_NOT_ALLOWED]);
        });
    });

    describe('bare key-value relation name', () => {
        // open allow-lists and a deny-list hook: the bare name must neither
        // pass the hook as a column nor address the whole map around it.
        function buildOpenRegistry() : SchemaRegistry {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                fields: {
                    validateMany: (names: string[]) => Object.fromEntries(
                        names.map((name) => [name, name !== 'attributes.salary']),
                    ),
                },
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            return registry;
        }

        it('drops the key-value relation name as a bare field', () => {
            const parser = new SimpleParser(buildOpenRegistry());

            const query = parser.parse({ fields: ['id', 'attributes'] }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toEqual(['id']);
            expect(query.relations.value).toEqual([]);
            expect(issueCodes(() => parser.parse({ fields: 'attributes' }, { schema: 'user', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_NOT_ALLOWED]);
        });

        it('drops the key-value relation name as a bare filter key', () => {
            const parser = new SimpleParser(buildOpenRegistry());

            const query = parser.parse({ filters: { attributes: 'null', id: '1' } }, { schema: 'user' });

            expect(isFilter(query.filters) ? [query.filters.field] : query.filters.value.map((f) => (f as IFilter).field))
                .toEqual(['id']);
            expect(issueCodes(() => parser.parse({ filters: { attributes: 'null' } }, { schema: 'user', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_NOT_ALLOWED]);
        });
    });

    describe('non-root position', () => {
        it('drops the include of a key-value relation reached from another root', () => {
            const parser = new SimpleParser(buildNestedRegistry());

            const query = parser.parse({ relations: ['user.attributes'] }, { schema: 'user_role' });

            expect(query.relations.value.map((relation) => relation.name)).toEqual(['user']);
        });

        it('drops filters through a key-value relation reached from another root', () => {
            const parser = new SimpleParser(buildNestedRegistry());

            const query = parser.parse({
                relations: ['user'],
                filters: {
                    'user.attributes.name': 'salary',
                    'user.attributes.value': '100',
                    id: '1',
                },
            }, { schema: 'user_role' });

            expect(leaves(query.filters).map((leaf) => leaf.field)).toEqual(['id']);
        });

        it('drops a fieldset of a key-value relation reached from another root', () => {
            const parser = new SimpleParser(buildNestedRegistry());

            const query = parser.parse({
                relations: ['user', 'user.attributes'],
                fields: { 'user.attributes': 'name,value' },
            }, { schema: 'user_role' });

            expect(query.relations.value.map((relation) => relation.name)).toEqual(['user']);
            expect(query.fields.value.map((field) => field.name)
                .filter((name) => name.startsWith('user.attributes'))).toEqual([]);
        });

        it('refuses the nested key-value relation under a throwing policy', () => {
            const parser = new SimpleParser(buildNestedRegistry());

            expect(issueCodes(() => parser.parse({ relations: ['user.attributes'] }, { schema: 'user_role', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_PATH_NOT_ALLOWED]);
            expect(issueCodes(() => parser.parse({
                relations: ['user'],
                filters: { 'user.attributes.name': 'salary' },
            }, { schema: 'user_role', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_PATH_NOT_ALLOWED]);
        });
    });

    describe('mapping', () => {
        it('resolves a mapped fieldset to keys of the key-value relation, gated by the parent', () => {
            const validateMany = vi.fn((names: string[]) => Object.fromEntries(names.map((name) => [name, true])));
            const parser = new SimpleParser(buildMappedRegistry(undefined, validateMany));

            const query = parser.parse({ fields: { custom: ['salary', 'ui.theme'] } }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)
                .filter((name) => name.startsWith('attributes.'))).toEqual([
                'attributes.app.salary',
                'attributes.app.ui.theme',
            ]);
            expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
            expect(validateMany).toHaveBeenCalledTimes(1);
            expect([...validateMany.mock.calls[0]![0]]
                .filter((name) => name.startsWith('attributes.')).sort()).toEqual([
                'attributes.app.salary',
                'attributes.app.ui.theme',
            ]);
        });

        it('keeps the operator of a mapped key-value field', () => {
            const validateMany = vi.fn((names: string[]) => Object.fromEntries(names.map((name) => [name, true])));
            const parser = new SimpleParser(buildMappedRegistry(undefined, validateMany));

            const query = parser.parse({ fields: { custom: ['-theme', '+salary', 'mode', '-ui.size'] } }, { schema: 'user' });

            expect(query.fields.value
                .filter((field) => field.name.startsWith('attributes.'))
                .map((field) => [field.name, field.operator])).toEqual([
                ['attributes.app.theme', FieldOperator.EXCLUDE],
                ['attributes.app.salary', FieldOperator.INCLUDE],
                ['attributes.app.mode', undefined],
                ['attributes.app.ui.size', FieldOperator.EXCLUDE],
            ]);
            expect([...validateMany.mock.calls[0]![0]]
                .filter((name) => name.startsWith('attributes.')).sort()).toEqual([
                'attributes.app.mode',
                'attributes.app.salary',
            ]);
        });

        it('drops a mapped key-value field the parent gate rejects', () => {
            const parser = new SimpleParser(buildMappedRegistry(undefined, (names) => Object.fromEntries(
                names.map((name) => [name, name !== 'attributes.app.salary']),
            )));

            const query = parser.parse({ fields: { custom: ['salary'] } }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)
                .filter((name) => name.startsWith('attributes.'))).toEqual([]);
        });

        it('resolves mapped filters to keys of the key-value relation, never through a registered schema', () => {
            const validate = vi.fn((leaf: IFilter) => leaf);
            const parser = new SimpleParser(buildMappedRegistry(validate));

            const query = parser.parse({
                filters: {
                    custom: { salary: '100' },
                    'custom.ui.theme': 'dark',
                    id: '1',
                },
            }, { schema: 'user' });

            expect(leaves(query.filters).map((leaf) => [leaf.field, leaf.value])).toEqual([
                ['id', 1],
                ['attributes.app.salary', 100],
                ['attributes.app.ui.theme', 'dark'],
            ]);
            expect(validate).not.toHaveBeenCalled();
        });

        it('keeps the key-value suffix literal while aliasing a root field', () => {
            const parser = new SimpleParser(buildMappedRegistry());

            const query = parser.parse({ filters: { 'attributes.app.theme': 'dark', theme: 'x' } }, { schema: 'user' });

            expect(leaves(query.filters).map((leaf) => leaf.field)).toEqual(['title', 'attributes.app.theme']);
        });

        it('resolves an alias whose target points into the key-value relation', () => {
            const parser = new SimpleParser(buildMappedRegistry());

            const query = parser.parse({ filters: { dept: 'sales' } }, { schema: 'user' });

            expect(leaves(query.filters).map((leaf) => [leaf.field, leaf.value])).toEqual([
                ['attributes.department', 'sales'],
            ]);
        });
    });

    describe('deferred key gate', () => {
        const gateOf = (query: { relations: { value: { name: string, keyValueGate?: unknown }[] } }, name: string) => query
            .relations.value.find((relation) => relation.name === name)?.keyValueGate as
            ((keys: string[]) => unknown) | undefined;

        it('binds the parent fields hook onto an included key-value relation, with the parse context', () => {
            const validateMany = vi.fn((names: string[], _context?: unknown, _scope?: unknown) => Object.fromEntries(
                names.map((name) => [name, name !== 'attributes.salary']),
            ));
            const parser = new SimpleParser(buildRegistry({ fields: validateMany }));
            const context = { actor: 'a' };

            const query = parser.parse({ relations: ['attributes', 'realm'] }, { schema: 'user', context });

            // the parse judges the implicit projection (#1017), never a key
            // of the key-value relation: nobody named one.
            expect(validateMany.mock.calls.flatMap(([names]) => names)
                .filter((name) => name.startsWith('attributes.'))).toEqual([]);
            expect(gateOf(query, 'realm')).toBeUndefined();

            validateMany.mockClear();

            const gate = gateOf(query, 'attributes')!;

            expect(gate(['attributes.department', 'attributes.salary'])).toEqual(['attributes.department']);
            expect(validateMany).toHaveBeenCalledWith(
                ['attributes.department', 'attributes.salary'],
                context,
                {
                    parameter: 'fields',
                    path: '',
                    schema: 'user',
                },
            );
        });

        it('binds the gate onto a key-value relation a fieldset implies', () => {
            const parser = new SimpleParser(buildRegistry({ fields: (names) => Object.fromEntries(names.map((name) => [name, true])) }));

            const query = parser.parse({ fields: { attributes: '-salary' } }, { schema: 'user' });

            expect(gateOf(query, 'attributes')).toBeDefined();
        });

        it('binds the gate on the async path too', async () => {
            const parser = new SimpleParser(buildRegistry({ fields: (names) => Object.fromEntries(names.map((name) => [name, true])) }));

            const query = await parser.parseAsync({ relations: ['attributes'] }, { schema: 'user' });

            expect(gateOf(query, 'attributes')!(['attributes.a'])).toEqual(['attributes.a']);
        });

        it('binds a gate refusing an async hook on the sync path, an async-capable one on the async path', async () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                fields: {
                    allowed: ['id'],
                    validateMany: async (names: string[]) => Object.fromEntries(names.map((name) => [name, name !== 'attributes.salary'])),
                },
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            const parser = new SimpleParser(registry);

            // the implicit projection meets the async hook at parse time.
            expect(() => parser.parse({ relations: ['attributes'] }, { schema: 'user' }))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER }));

            const sync = gateOf(parser.parse(
                { relations: ['attributes'] },
                { schema: 'user', parameters: ['relations'] },
            ), 'attributes')!;

            expect(() => sync(['attributes.a'])).toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER }));

            const async = gateOf(await parser.parseAsync({ relations: ['attributes'] }, { schema: 'user' }), 'attributes')!;

            await expect(async(['attributes.a', 'attributes.salary'])).resolves.toEqual(['attributes.a']);
        });

        it('keeps the gate when merged with a server query naming the relation, on either side', () => {
            const fields = (names: string[]) => Object.fromEntries(names.map((name) => [name, name !== 'attributes.salary']));
            const parser = new SimpleParser(buildRegistry({ fields }));
            const server = defineQuery({ relations: ['attributes'] });

            for (const input of [{ relations: ['attributes'] }, { fields: { attributes: '-location' } }]) {
                const client = parser.parse(input, { schema: 'user' });

                for (const merged of [mergeQueries(server, client), mergeQueries(client, server)]) {
                    const gate = gateOf(merged, 'attributes');

                    expect(gate).toBeDefined();
                    expect(gate!(['attributes.department', 'attributes.salary'])).toEqual(['attributes.department']);
                }
            }
        });

        it('binds no gate without a fields hook', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({ relations: ['attributes'] }, { schema: 'user' });

            expect(query.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
            expect(gateOf(query, 'attributes')).toBeUndefined();
        });
    });
});
