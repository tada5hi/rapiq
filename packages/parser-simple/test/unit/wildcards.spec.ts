/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IField,
    IFilter,
    IFilters,
    KeyValidationScope,
    KeyValidationVerdict,
    KeyValidationVerdictRecord,
    ObjectLiteral,
} from '@rapiq/core';
import {
    ErrorCode,
    FieldOperator,
    FilterFieldOperator,
    ITSELF,
    SchemaError,
    SchemaRegistry,
    defineSchema,
    eq,
    isFilter,
    not,
} from '@rapiq/core';
import {
    SimpleFieldsParser,
    SimpleFiltersParser,
    SimpleParser,
    SimpleSortsParser,
} from '../../src';

type Hook = (names: string[]) => KeyValidationVerdictRecord | Promise<KeyValidationVerdictRecord>;

type Validate = (name: string, context: unknown, scope: KeyValidationScope) => KeyValidationVerdict;

function buildRegistry(options: {
    hook?: Hook,
    validate?: Validate,
    default?: string[] 
} = {}) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'user',
        fields: {
            allowed: ['id', 'name', 'attributes.*'],
            ...(options.default ? { default: options.default } : {}),
            ...(options.hook ? { validateMany: options.hook } : {}),
            ...(options.validate ? { validate: options.validate } : {}),
        },
        filters: { allowed: ['id', 'attributes.*'] },
        sorts: { allowed: ['id', 'attributes.*'] },
        relations: { allowed: ['realm'] },
    }));
    registry.add(defineSchema({
        name: 'realm',
        fields: { allowed: ['id', 'name'] },
        filters: { allowed: ['id', 'name'] },
    }));
    registry.add(defineSchema<ObjectLiteral>({
        name: 'user_role',
        fields: { allowed: ['id'] },
        filters: { allowed: ['id'] },
        sorts: { allowed: ['id'] },
        relations: { allowed: ['user'] },
        schemaMapping: { user: 'user' },
    }));
    registry.add(defineSchema({
        name: 'plain',
        fields: { allowed: ['id', 'attributes'] },
        filters: { allowed: ['id'] },
        sorts: { allowed: ['id'] },
    }));

    return registry;
}

function names(fields: { value: IField[] }) : string[] {
    return fields.value.map((field) => (field.operator === FieldOperator.EXCLUDE ? `-${field.name}` : field.name));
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

function issueCodes(fn: () => unknown) : string[] {
    try {
        fn();
    } catch (e) {
        const issues = (e as { issues?: Array<{ code: string, issues?: Array<{ code: string }> }> }).issues ?? [];

        return issues.flatMap((issue) => (issue.issues ? issue.issues.map((child) => child.code) : [issue.code]));
    }

    return [];
}

describe('wildcard allow-list entries', () => {
    describe('schema', () => {
        it('refuses a malformed wildcard entry at definition time', () => {
            expect(() => defineSchema({ name: 'x', fields: { allowed: ['a.b.*'] } })).toThrow(SchemaError);
            expect(() => defineSchema({ name: 'x', filters: { allowed: ['__proto__.*'] } })).toThrow(SchemaError);
            expect(() => defineSchema({ name: 'x', fields: { allowed: ['a.*'], default: ['a.*'] } as any })).toThrow(SchemaError);
        });
    });

    describe('fields', () => {
        it('admits keys below the prefix, a dotted key being one key', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            expect(names(parser.parse('id,attributes.department,attributes.app.theme', { schema: 'user' }))).toEqual([
                'id',
                'attributes.department',
                'attributes.app.theme',
            ]);
            expect(names(parser.parse({ attributes: 'app.theme,department' }, { schema: 'user' }))).toEqual([
                'attributes.app.theme',
                'attributes.department',
            ]);
        });

        it('takes the free-form key grammar and keeps the operator', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            const output = parser.parse(
                { attributes: ['app-theme', '+oidc:sub', '2fa'] },
                { schema: 'user', throwOnFailure: true },
            );

            expect(output.value.map((field) => [field.name, field.operator])).toEqual([
                ['attributes.app-theme', undefined],
                ['attributes.2fa', undefined],
                ['attributes.oidc:sub', undefined],
            ]);
        });

        it('refuses an invalid or reserved key segment as keyInvalid', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            for (const input of ['attributes.x-', 'attributes.a..b', 'attributes.', 'attributes.__proto__', 'attributes.app.constructor']) {
                expect(issueCodes(() => parser.parse(input, { schema: 'user', throwOnFailure: true }))).toEqual([
                    ErrorCode.KEY_INVALID,
                ]);
            }
        });

        it('does not expand a wildcard entry into the implicit projection', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            expect(names(parser.parse(undefined, { schema: 'user' }))).toEqual(['id', 'name']);
            expect(names(parser.parse('-name', { schema: 'user' }))).toEqual(['id']);
        });

        it('reads the whole prefix only when named, or listed in default', () => {
            expect(names(new SimpleFieldsParser(buildRegistry()).parse('id,attributes', { schema: 'user' })))
                .toEqual(['id', 'attributes']);
            expect(names(new SimpleFieldsParser(buildRegistry({ default: ['id', 'attributes'] })).parse(undefined, { schema: 'user' })))
                .toEqual(['id', 'attributes']);
        });

        it('keeps an exclusion below a whole-prefix read', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            expect(names(parser.parse('id,attributes,-attributes.salary', { schema: 'user' }))).toEqual([
                'id',
                'attributes',
                '-attributes.salary',
            ]);
            expect(names(parser.parse('id,-attributes.salary', { schema: 'user' }))).toEqual(['id']);
        });

        it('counts a wildcard key as a key of its level when the client excludes the others', () => {
            expect(names(new SimpleFieldsParser(buildRegistry({ default: ['id'] }))
                .parse('attributes.department,-id', { schema: 'user', throwOnFailure: true })))
                .toEqual(['attributes.department']);
            expect(names(new SimpleFieldsParser(buildRegistry())
                .parse('attributes.department,-id', { schema: 'user', throwOnFailure: true })))
                .toEqual(['attributes.department']);
            expect(names(new SimpleFieldsParser(buildRegistry({ default: ['id'] }))
                .parse('attributes.app.theme,-attributes.salary', { schema: 'user', throwOnFailure: true })))
                .toEqual(['attributes.app.theme']);
        });

        it('keeps the input order of wildcard keys among the other keys', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            expect(names(parser.parse('attributes.b,id,attributes.a.x,name', { schema: 'user' })))
                .toEqual(['attributes.b', 'id', 'attributes.a.x', 'name']);
            expect(names(parser.parse({ attributes: 'app.theme,-salary' }, { schema: 'user' })))
                .toEqual(['attributes.app.theme']);
        });

        it('refuses keys below a prefix the allow-list does not declare a wildcard', () => {
            const parser = new SimpleFieldsParser(buildRegistry());

            expect(names(parser.parse('id,attributes.department', { schema: 'plain' }))).toEqual(['id']);
        });

        it('hands the full names to the hook', () => {
            const seen : string[][] = [];
            const parser = new SimpleFieldsParser(buildRegistry({
                hook: (input) => {
                    seen.push(input);

                    return Object.fromEntries(input.map((name) => [name, name !== 'attributes.salary']));
                },
            }));

            expect(names(parser.parse('id,attributes.department,attributes.salary', { schema: 'user' }))).toEqual([
                'id',
                'attributes.department',
            ]);
            expect(seen.flat()).toEqual(['id', 'attributes.department', 'attributes.salary']);
        });

        it('never hands a whole-prefix read named like a registered schema to the relations hook', () => {
            const seen : string[] = [];
            const registry = buildRegistry();

            registry.add(defineSchema({ name: 'attributes', fields: { allowed: ['id'] } }));
            registry.add(defineSchema<ObjectLiteral>({
                name: 'user',
                fields: { allowed: ['id', 'name', 'attributes.*'] },
                relations: {
                    allowed: ['realm'],
                    validate: (name: string) => {
                        seen.push(name);

                        return false;
                    },
                },
            }));

            expect(names(new SimpleFieldsParser(registry).parse('id,attributes', { schema: 'user', throwOnFailure: true })))
                .toEqual(['id', 'attributes']);
            expect(seen).toEqual([]);
        });

        it('applies below a relation through schemaMapping', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({
                relations: ['user'],
                fields: { user: 'id,attributes.department,attributes.app.theme' },
            }, { schema: 'user_role' });

            expect(names(query.fields)).toContain('user.attributes.department');
            expect(names(query.fields)).toContain('user.attributes.app.theme');
        });
    });

    describe('whole-prefix read', () => {
        const nameSuffixCondition = not(eq(ITSELF, 'salary_band'));
        // the documented shape: the wildcard entry names the whole-prefix
        // read, every other name a field or a named key.
        const answering = (verdict: unknown) : Hook => (input) => Object.fromEntries(
            input.map((name) => [name, name === 'attributes.*' ? verdict : name !== 'attributes.salary']),
        ) as KeyValidationVerdictRecord;

        it('reads every key without a hook', () => {
            const field = new SimpleFieldsParser(buildRegistry()).parse('attributes', { schema: 'user' }).value[0] as IField;

            expect(field.name).toEqual('attributes');
            expect(field.nameSuffixCondition).toBeUndefined();
        });

        it('judges the wildcard entry once, alongside the named keys of its level', () => {
            const seen : string[][] = [];
            const parser = new SimpleFieldsParser(buildRegistry({
                hook: (input) => {
                    seen.push(input);

                    return answering(true)(input);
                },
            }));

            const output = parser.parse('id,attributes,attributes.department', { schema: 'user', throwOnFailure: true });

            expect(names(output)).toEqual(['id', 'attributes', 'attributes.department']);
            expect(output.value.every((field) => typeof field.nameSuffixCondition === 'undefined')).toBe(true);
            expect(seen).toEqual([['id', 'attributes.*', 'attributes.department']]);
        });

        it('rejects the read on a false verdict like any field', () => {
            const parser = new SimpleFieldsParser(buildRegistry({ hook: answering(false) }));

            expect(names(parser.parse('id,attributes', { schema: 'user' }))).toEqual(['id']);
            expect(issueCodes(() => parser.parse('id,attributes', { schema: 'user', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_VALIDATE_REJECTED]);
        });

        it('attaches the name suffix condition a hook answers to a requested read', async () => {
            const parser = new SimpleFieldsParser(buildRegistry({ hook: answering(nameSuffixCondition) }));
            const output = parser.parse('id,attributes', { schema: 'user', throwOnFailure: true });

            expect(names(output)).toEqual(['id', 'attributes']);
            expect((output.value[1] as IField).nameSuffixCondition).toBe(nameSuffixCondition);
            expect((output.value[1] as IField).condition).toBeUndefined();
            expect((output.value[0] as IField).nameSuffixCondition).toBeUndefined();

            const async = new SimpleFieldsParser(buildRegistry({ hook: async (input) => answering(nameSuffixCondition)(input) }));
            const asyncOutput = await async.parseAsync('id,attributes', { schema: 'user', throwOnFailure: true });

            expect((asyncOutput.value[1] as IField).nameSuffixCondition).toBe(nameSuffixCondition);
        });

        it('refuses a name suffix condition naming another field than ITSELF', () => {
            const parser = new SimpleFieldsParser(buildRegistry({ hook: answering(eq('realm_id', 'a')) }));

            expect(names(parser.parse('id,attributes', { schema: 'user' }))).toEqual(['id']);
            expect(issueCodes(() => parser.parse('id,attributes', { schema: 'user', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_VALIDATE_REJECTED]);
        });

        it('keeps a named key judged per name, its condition hiding the value on some rows', () => {
            const parser = new SimpleFieldsParser(buildRegistry({ hook: (input) => Object.fromEntries(input.map((name) => [name, name === 'attributes.salary' ? eq('realm_id', 'a') : true])) }));

            const field = parser.parse('attributes.salary', { schema: 'user' }).value[0] as IField;

            expect(field.condition).toEqual(eq('realm_id', 'a'));
            expect(field.nameSuffixCondition).toBeUndefined();
        });

        it('serves a read listed in default by its verdict: every key, none, or the keys a name suffix condition keeps', () => {
            // every key for an admin, a name suffix condition for everybody else
            const parser = new SimpleFieldsParser(buildRegistry({
                default: ['id', 'attributes'],
                validate: (name, context) => {
                    if (name !== 'attributes.*') {
                        return true;
                    }

                    return (context as { admin?: boolean }).admin ? true : nameSuffixCondition;
                },
            }));

            const admin = parser.parse(undefined, {
                schema: 'user',
                throwOnFailure: true,
                context: { admin: true },
            });
            const other = parser.parse(undefined, {
                schema: 'user',
                throwOnFailure: true,
                context: {},
            });

            expect(names(admin)).toEqual(['id', 'attributes']);
            expect((admin.value[1] as IField).nameSuffixCondition).toBeUndefined();
            expect(names(other)).toEqual(['id', 'attributes']);
            expect((other.value[1] as IField).nameSuffixCondition).toBe(nameSuffixCondition);
            expect(names(new SimpleFieldsParser(buildRegistry({ hook: answering(false), default: ['id', 'attributes'] }))
                .parse(undefined, { schema: 'user', throwOnFailure: true }))).toEqual(['id']);
        });

        it('restricts the keys of a requested read the default lists too', () => {
            const parser = new SimpleFieldsParser(buildRegistry({ hook: answering(nameSuffixCondition), default: ['id', 'attributes'] }));
            const output = parser.parse('attributes', { schema: 'user', throwOnFailure: true });

            expect(names(output)).toEqual(['attributes']);
            expect((output.value[0] as IField).nameSuffixCondition).toBe(nameSuffixCondition);
        });

        it('judges a default reaching a related wildcard prefix by the related schema', () => {
            const parse = (verdict: KeyValidationVerdict) => {
                const seen : [string, string][] = [];
                const registry = buildRegistry({
                    validate: (name, _context, scope) => {
                        seen.push([name, scope.path]);

                        return name === 'attributes.*' ? verdict : name !== 'attributes.salary';
                    },
                });

                registry.add(defineSchema<ObjectLiteral>({
                    name: 'user_role',
                    fields: {
                        allowed: ['id'],
                        default: ['id', 'user.attributes', 'user.attributes.department', 'user.attributes.salary'],
                    },
                    relations: { allowed: ['user'] },
                    schemaMapping: { user: 'user' },
                }));

                const output = new SimpleFieldsParser(registry).parse(undefined, { schema: 'user_role', throwOnFailure: true });

                return { names: names(output), seen };
            };

            expect(parse(true)).toEqual({
                names: ['id', 'user.attributes', 'user.attributes.department'],
                seen: [['attributes.*', 'user'], ['attributes.department', 'user'], ['attributes.salary', 'user']],
            });
            expect(parse(false).names).toEqual(['id', 'user.attributes.department']);
            expect(parse(nameSuffixCondition).names).toEqual(['id', 'user.attributes', 'user.attributes.department']);
        });

        it('judges a read below a relation by the related schema, in its scope', () => {
            const seen : [string, string][] = [];
            const parser = new SimpleParser(buildRegistry({
                validate: (name, _context, scope) => {
                    seen.push([name, scope.path]);

                    return name === 'attributes.*' ? nameSuffixCondition : true;
                },
            }));

            const query = parser.parse(
                { relations: ['user'], fields: { user: 'id,attributes' } },
                { schema: 'user_role', throwOnFailure: true },
            );

            expect(query.fields.value.find((field) => field.name === 'user.attributes')?.nameSuffixCondition).toBe(nameSuffixCondition);
            expect(seen).toEqual([['id', 'user'], ['attributes.*', 'user']]);
        });
    });

    describe('filters', () => {
        it('admits a dotted key as one key, flat or nested', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            for (const input of [
                { 'attributes.app.theme': 'dark', id: 1 },
                { attributes: { app: { theme: 'dark' } }, id: 1 },
            ]) {
                const output = leaves(parser.parse(input, { schema: 'user' }) as IFilters);

                expect(output.map((leaf) => [leaf.field, leaf.operator, leaf.value])).toEqual(expect.arrayContaining([
                    ['attributes.app.theme', FilterFieldOperator.EQUAL, 'dark'],
                    ['id', FilterFieldOperator.EQUAL, 1],
                ]));
            }
        });

        it('refuses a bare prefix and an invalid key', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            expect(issueCodes(() => parser.parse({ attributes: 'x' }, { schema: 'user', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_NOT_ALLOWED]);
            expect(issueCodes(() => parser.parse({ 'attributes.__proto__': 'x' }, { schema: 'user', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_INVALID]);
        });

        it('keeps a key below the prefix whole, refusing an empty segment', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            for (const key of ['attributes..x', 'attributes.']) {
                expect(issueCodes(() => parser.parse({ [key]: '1' }, { schema: 'user', throwOnFailure: true })))
                    .toEqual([ErrorCode.KEY_INVALID]);
            }

            expect(leaves(parser.parse({ 'attributes.tags.0': 'a' }, { schema: 'user' }) as IFilters)
                .map((leaf) => [leaf.field, leaf.operator, leaf.value]))
                .toEqual([['attributes.tags.0', FilterFieldOperator.EQUAL, 'a']]);
        });

        it('keeps a key below the prefix whole below a relation too', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            for (const key of ['user.attributes..x', 'user.attributes.']) {
                expect(issueCodes(() => parser.parse({ [key]: '1' }, { schema: 'user_role', throwOnFailure: true })))
                    .toEqual([ErrorCode.KEY_INVALID]);
            }

            expect(leaves(parser.parse({ 'user.attributes.tags.0': 'a' }, { schema: 'user_role' }) as IFilters)
                .map((leaf) => [leaf.field, leaf.operator, leaf.value]))
                .toEqual([['user.attributes.tags.0', FilterFieldOperator.EQUAL, 'a']]);
        });

        it('applies below a relation and hands the full name to the leaf hook', () => {
            const seen : string[] = [];
            const registry = buildRegistry();

            registry.add(defineSchema({
                name: 'user',
                fields: { allowed: ['id'] },
                filters: {
                    allowed: ['id', 'attributes.*'],
                    validate: (leaf) => {
                        seen.push(leaf.field);

                        return leaf;
                    },
                },
            }));

            const output = leaves(new SimpleFiltersParser(registry).parse(
                { user: { attributes: { department: 'sales' } } },
                { schema: 'user_role' },
            ) as IFilters);

            expect(output.map((leaf) => leaf.field)).toEqual(['user.attributes.department']);
            expect(seen).toEqual(['attributes.department']);
        });
    });

    describe('mapping', () => {
        function buildMappedRegistry(validateMany?: Hook) : SchemaRegistry {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                fields: {
                    allowed: ['id', 'name', 'attributes.*'],
                    mapping: { custom: 'attributes.app' },
                    ...(validateMany ? { validateMany } : {}),
                },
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

        it('resolves a fieldset group whose alias lands below a wildcard prefix, judged by the schema hook', () => {
            const seen : string[] = [];
            const parser = new SimpleParser(buildMappedRegistry((keys) => {
                seen.push(...keys);

                return Object.fromEntries(keys.map((key) => [key, key !== 'attributes.app.secret']));
            }));

            const query = parser.parse({ fields: { custom: ['salary', 'ui.theme', 'secret'] } }, { schema: 'user' });

            expect(names(query.fields)).toEqual(['attributes.app.salary', 'attributes.app.ui.theme']);
            expect([...seen].sort()).toEqual(['attributes.app.salary', 'attributes.app.secret', 'attributes.app.ui.theme']);
        });

        it('resolves filters whose alias lands below a wildcard prefix, never through a registered schema', () => {
            const parser = new SimpleParser(buildMappedRegistry());

            const query = parser.parse({
                filters: {
                    custom: { salary: '100' },
                    'custom.ui.theme': 'dark',
                    dept: 'sales',
                    id: '1',
                },
            }, { schema: 'user' });

            expect(leaves(query.filters).map((leaf) => [leaf.field, leaf.value])).toEqual(expect.arrayContaining([
                ['id', 1],
                ['attributes.app.salary', 100],
                ['attributes.app.ui.theme', 'dark'],
                ['attributes.department', 'sales'],
            ]));
            expect(leaves(query.filters)).toHaveLength(4);
        });

        it('keeps a key below a wildcard prefix literal while aliasing a root field', () => {
            const parser = new SimpleParser(buildMappedRegistry());

            const query = parser.parse({ filters: { 'attributes.app.theme': 'dark', theme: 'x' } }, { schema: 'user' });

            expect(leaves(query.filters).map((leaf) => leaf.field).sort()).toEqual(['attributes.app.theme', 'title']);
        });
    });

    describe('relations', () => {
        function buildOpenRegistry() : SchemaRegistry {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                fields: { allowed: ['id', 'attributes.*'] },
            }));

            return registry;
        }

        it('drops an include of a wildcard prefix: the keys are read through fields', async () => {
            const parser = new SimpleParser(buildOpenRegistry());

            for (const input of [['attributes'], ['attributes.app'], 'attributes,realm']) {
                expect(parser.parse({ relations: input }, { schema: 'user' }).relations.value
                    .map((relation) => relation.name)
                    .filter((name) => name.startsWith('attributes'))).toEqual([]);
                expect((await parser.parseAsync({ relations: input }, { schema: 'user' })).relations.value
                    .map((relation) => relation.name)
                    .filter((name) => name.startsWith('attributes'))).toEqual([]);
            }

            expect(names(parser.parse({ fields: 'attributes' }, { schema: 'user' }).fields)).toEqual(['attributes']);
        });

        it('refuses an include of a wildcard prefix under a throwing policy', () => {
            const parser = new SimpleParser(buildOpenRegistry());

            expect(issueCodes(() => parser.parse({ relations: ['attributes'] }, { schema: 'user', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_NOT_ALLOWED]);
        });
    });

    describe('sorts', () => {
        it('admits a wildcard key and refuses it without a wildcard entry', () => {
            const parser = new SimpleSortsParser(buildRegistry());

            expect(parser.parse('-attributes.app.theme,id', { schema: 'user' }).value.map((sort) => [sort.name, sort.operator]))
                .toEqual([['attributes.app.theme', 'DESC'], ['id', 'ASC']]);
            expect(parser.parse('attributes.x,id', { schema: 'plain' }).value.map((sort) => sort.name)).toEqual(['id']);
        });

        it('never descends through a wildcard prefix of another parameter into a schema named like it', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                fields: { allowed: ['id', 'attributes.*'] },
                filters: { allowed: ['id', 'attributes.*'] },
                sorts: { allowed: ['id'] },
            }));
            registry.add(defineSchema({ name: 'attributes', sorts: { allowed: ['salary'] } }));

            const parser = new SimpleSortsParser(registry);

            expect(parser.parse('attributes.salary,id', { schema: 'user' }).value.map((sort) => sort.name)).toEqual(['id']);
            expect(issueCodes(() => parser.parse('attributes.salary', { schema: 'user', throwOnFailure: true })))
                .toEqual([ErrorCode.KEY_PATH_NOT_ALLOWED]);
        });

        it('keeps the input order of wildcard keys among the keys of their level', () => {
            const parser = new SimpleSortsParser(buildRegistry());

            expect(parser.parse('name,-attributes.app.theme,id', { schema: 'user' }).value.map((sort) => sort.name))
                .toEqual(['attributes.app.theme', 'id']);
            expect(parser.parse('-attributes.b,id,attributes.a', { schema: 'user' }).value.map((sort) => sort.name))
                .toEqual(['attributes.b', 'id', 'attributes.a']);
        });
    });
});
