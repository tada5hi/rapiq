/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    FieldsParseError,
    ITSELF,
    KeyResolutionErrorCode,
    Parameter,
    Query,
    ResolutionScope,
    SchemaError,
    SchemaRegistry,
    and,
    applyKeySchemaValidation,
    applyKeySchemaValidationAsync,
    defineQuery,
    defineRelationsSchema,
    defineSchema,
    eq,
    mergeQueries,
    not,
    or,
    startsWith,
} from '../../../src';
import type { ICondition, MapKeys, WildcardKeys } from '../../../src';
import { isFreeFormKeyValid, matchWildcard } from '../../../src/utils';

function buildRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: { allowed: ['id', 'attributes.*'] },
        filters: { allowed: ['id', 'attributes.*'] },
        sorts: { allowed: ['id'] },
    }));
    registry.add(defineSchema<Record<string, any>>({
        name: 'user_role',
        filters: { allowed: ['id'] },
        relations: { allowed: ['user'] },
        schemaMapping: { user: 'user' },
    }));

    return registry;
}

describe('wildcard allow-list entries', () => {
    describe('utils', () => {
        it('matches a wildcard entry, everything after the prefix being one key', () => {
            expect(matchWildcard(['id', 'attributes.*'], 'attributes.app.theme')).toEqual({ prefix: 'attributes', key: 'app.theme' });
            expect(matchWildcard(['id', 'attributes.*'], 'attributes')).toBeUndefined();
            expect(matchWildcard(['id', 'attributes.*'], 'attributes.')).toEqual({ prefix: 'attributes', key: '' });
            expect(matchWildcard(['id', 'attributes.*'], 'attributesx.a')).toBeUndefined();
        });

        it('checks the free-form key grammar', () => {
            for (const key of ['department', 'app.theme', 'app-theme', 'oidc:sub', '2fa', 'tags.0']) {
                expect(isFreeFormKeyValid(key)).toBe(true);
            }

            for (const key of ['', '-x', 'x-', 'a..b', 'a.', '.a', 'a\\.b', 'a b', '__proto__', 'app.constructor']) {
                expect(isFreeFormKeyValid(key)).toBe(false);
            }
        });
    });

    describe('schema', () => {
        it('refuses a malformed wildcard entry in any allow-list', () => {
            const entries = ['*', '.*', 'attributes.**', 'attributes.*.x', 'a.b.*', '__proto__.*'];

            for (const parameter of ['fields', 'filters', 'sorts']) {
                for (const entry of entries) {
                    expect(() => defineSchema({ name: 'x', [parameter]: { allowed: ['id', entry] } }))
                        .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
                }
            }
        });

        it('refuses a wildcard in a default', () => {
            expect(() => defineSchema({ name: 'x', fields: { default: ['a.*'] } as any }))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => defineSchema({ name: 'x', sorts: { allowed: ['id'], default: { 'attributes.*': 'ASC' } } as any }))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => defineSchema({ name: 'x', sorts: { default: { '*': 'ASC' } } as any }))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
        });

        it('refuses a malformed wildcard or a wildcard default set after construction', () => {
            const schema = defineSchema({
                name: 'x',
                fields: { allowed: ['id', 'attributes.*'] },
                filters: { allowed: ['id', 'attributes.*'] },
            });

            expect(() => schema.fields.setDefault(['attributes.*'] as any))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => schema.fields.setAllowed(['a.**'] as any))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => schema.filters.setAllowed(['a.b.*'] as any))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));

            // a refused list is never assigned
            expect(schema.fields.default).toEqual([]);
            expect(schema.fields.allowed).toEqual(['id', 'attributes.*']);
            expect(schema.filters.allowed).toEqual(['id', 'attributes.*']);
        });

        it('refuses a leftover relations.keyValue declaration with a migration hint', () => {
            // from a variable, a spread or plain JS: the type no longer
            // carries it, so only the runtime can tell.
            const legacy : Record<string, any> = { allowed: ['attributes'], keyValue: ['attributes'] };

            let error : unknown;

            try {
                defineSchema({ name: 'user', relations: legacy });
            } catch (e) {
                error = e;
            }

            expect(error).toBeInstanceOf(SchemaError);
            expect(error).toMatchObject({ code: ErrorCode.KEY_UNKNOWN });
            expect((error as Error).message).toContain('attributes.*');
            expect((error as Error).message).toContain('prefix');

            expect(() => defineRelationsSchema({ ...legacy, keyValue: undefined } as Record<string, any>))
                .toThrow(expect.objectContaining({ code: ErrorCode.KEY_UNKNOWN }));
        });

        it('refuses an unknown relations option', () => {
            expect(() => defineSchema({ name: 'user', relations: { allowed: ['realm'], include: ['realm'] } as any }))
                .toThrow(expect.objectContaining({ code: ErrorCode.KEY_UNKNOWN }));

            expect(() => defineSchema({
                name: 'user',
                relations: {
                    name: 'user',
                    throwOnFailure: true,
                    strict: true,
                    schemaMapping: {},
                    allowed: ['realm'],
                    default: ['realm'],
                    includeParents: true,
                    mapping: { r: 'realm' },
                    pathMapping: {},
                    validate: () => true,
                },
            })).not.toThrow();
        });

        it('refuses a wildcard prefix the schema also declares a relation', () => {
            expect(() => defineSchema({
                name: 'x',
                fields: { allowed: ['id', 'attributes.*'] },
                relations: { default: ['attributes'] },
            })).toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => defineSchema({
                name: 'x',
                filters: { allowed: ['id', 'realm.*'] },
                relations: { allowed: ['realm'] },
            })).toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
        });

        it('types wildcard entries for string-indexed map properties', () => {
            type Profile = {
                id: string, 
                name: string, 
                attributes?: Record<string, unknown> | null 
            };

            const schema = defineSchema<Profile>({
                name: 'profile',
                fields: { allowed: ['id', 'attributes.*'] },
                filters: { allowed: ['id', 'attributes.*'] },
                sorts: { allowed: ['attributes.*'] },
            });

            // @ts-expect-error a scalar column takes no wildcard
            const scalar : WildcardKeys<Profile> = 'name.*';

            const query = defineQuery<Profile>({ fields: ['id', 'attributes.department', '-attributes.app.theme'] });

            expectTypeOf<MapKeys<Profile>>().toEqualTypeOf<'attributes'>();
            expect(query.fields.value.map((field) => field.name)).toEqual(['id', 'attributes.department', 'attributes.app.theme']);
            expect(schema.fields.allowed).toEqual(['id', 'attributes.*']);
            expect(scalar).toBeDefined();
        });
    });

    describe('resolver', () => {
        it('resolves a key below a wildcard as one name of the scope', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.app.theme')).toMatchObject({
                success: true,
                name: 'attributes.app.theme',
                path: [],
            });
        });

        it('refuses an invalid or reserved key, a bare prefix and an array operator target', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.-x')).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_INVALID });
            expect(scope.resolveKey('attributes.a.__proto__')).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_INVALID });
            expect(scope.resolveKey('attributes')).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_NOT_PERMITTED });
            expect(scope.resolveKey('attributes.tags', 'attributes.tags', { relationTarget: true }))
                .toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_NOT_PERMITTED });
        });

        it('admits the bare prefix as a whole-prefix read of fields only', () => {
            const registry = buildRegistry();
            const fields = ResolutionScope.for(registry, Parameter.FIELDS, 'user');

            expect(fields.resolveKey('attributes')).toMatchObject({ success: true, name: 'attributes' });
            expect(fields.isParameterWildcardPrefix('attributes')).toBe(true);
            expect(fields.isParameterWildcardPrefix('id')).toBe(false);
        });

        it('refuses a key below a prefix the parameter declares no wildcard for', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.SORTS, 'user');

            expect(scope.resolveKey('attributes.x').success).toBe(false);
        });

        it('never descends through a wildcard prefix into a schema named like it, in any parameter', () => {
            const registry = buildRegistry();

            registry.add(defineSchema({
                name: 'attributes',
                fields: { allowed: ['salary'] },
                filters: { allowed: ['salary'] },
                sorts: { allowed: ['salary'] },
            }));
            registry.add(defineSchema({ name: 'profile', fields: { allowed: ['id', 'attributes.*'] } }));

            const refused = { success: false, code: KeyResolutionErrorCode.PATH_NOT_PERMITTED };

            // a parameter without the wildcard entry: the prefix is still no relation.
            expect(ResolutionScope.for(registry, Parameter.SORTS, 'user').resolveKey('attributes.salary')).toMatchObject(refused);
            expect(ResolutionScope.for(registry, Parameter.SORTS, 'user_role').resolveKey('user.attributes.salary')).toMatchObject(refused);
            expect(ResolutionScope.for(registry, Parameter.SORTS, 'user').descend('attributes') instanceof ResolutionScope).toBe(false);

            for (const parameter of [Parameter.FILTERS, Parameter.SORTS] as const) {
                expect(ResolutionScope.for(registry, parameter, 'profile').resolveKey('attributes.salary')).toMatchObject(refused);
            }

            expect(() => ResolutionScope.for(registry, Parameter.SORTS, 'user', { throwOnFailure: true }).resolveKey('attributes.salary'))
                .toThrow(expect.objectContaining({ code: ErrorCode.KEY_PATH_NOT_ALLOWED }));

            // a parameter with the wildcard entry keeps the key under its full name.
            for (const parameter of [Parameter.FIELDS, Parameter.FILTERS] as const) {
                expect(ResolutionScope.for(registry, parameter, 'user').resolveKey('attributes.salary')).toMatchObject({
                    success: true,
                    name: 'attributes.salary',
                    path: [],
                });
            }
        });

        it('applies below a relation, recording only the relation traversed', () => {
            const sink : { path: string }[] = [];
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user_role', { obligationSink: sink as any });

            expect(scope.resolveKey('user.attributes.department')).toMatchObject({
                success: true,
                name: 'attributes.department',
                path: ['user'],
            });
            expect(sink.map((entry) => entry.path)).toEqual(['user']);
        });

        it('records no relation obligation for a whole-prefix read named like a registered schema', () => {
            const registry = buildRegistry();

            registry.add(defineSchema({ name: 'attributes', fields: { allowed: ['id'] } }));

            const root : { path: string }[] = [];
            const nested : { path: string }[] = [];

            expect(ResolutionScope.for(registry, Parameter.FIELDS, 'user', { obligationSink: root as any })
                .resolveKey('attributes')).toMatchObject({ success: true, name: 'attributes' });
            expect(ResolutionScope.for(registry, Parameter.FIELDS, 'user_role', { obligationSink: nested as any })
                .resolveKey('user.attributes')).toMatchObject({
                success: true, 
                name: 'attributes', 
                path: ['user'], 
            });

            expect(root).toEqual([]);
            expect(nested.map((entry) => entry.path)).toEqual(['user']);
        });

        it('owns the full name for the filters hook and never descends into the prefix', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user_role');

            expect(scope.lookupOwner('user.attributes.app.theme')).toMatchObject({
                name: 'attributes.app.theme',
                path: ['user'],
            });
            expect(ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user', { throwOnFailure: true })
                .descend('attributes') instanceof ResolutionScope).toBe(false);
        });
    });

    describe('mapping', () => {
        function buildMappedRegistry() : SchemaRegistry {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                fields: { allowed: ['id', 'name', 'attributes.*'], mapping: { custom: 'attributes.app' } },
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

        it('never descends from an alias landing below a wildcard prefix into a registered schema', () => {
            const registry = buildMappedRegistry();

            for (const parameter of [Parameter.FIELDS, Parameter.FILTERS] as const) {
                const scope = ResolutionScope.for(registry, parameter, 'user');

                expect(scope.descend('custom') instanceof ResolutionScope).toBe(false);
            }
        });

        it('keeps a key below a wildcard prefix literal while aliasing a root field', () => {
            const scope = ResolutionScope.for(buildMappedRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.app.theme')).toMatchObject({
                success: true,
                path: [],
                name: 'attributes.app.theme',
            });
            expect(scope.resolveKey('theme')).toMatchObject({
                success: true,
                path: [],
                name: 'title',
            });
        });

        it('resolves an alias whose target lies below a wildcard prefix', () => {
            const scope = ResolutionScope.for(buildMappedRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('dept')).toMatchObject({
                success: true,
                path: [],
                name: 'attributes.department',
            });
            expect(scope.resolveKey('custom.theme')).toMatchObject({
                success: true,
                path: [],
                name: 'attributes.app.theme',
            });
        });
    });

    describe('relations', () => {
        it('refuses an include of a wildcard prefix like a relation the schema does not permit', () => {
            const registry = buildRegistry();
            const root = ResolutionScope.for(registry, Parameter.RELATIONS, 'user');

            expect(root.resolveKey('attributes')).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_NOT_PERMITTED });
            expect(root.resolveKey('attributes.app')).toMatchObject({ success: false, code: KeyResolutionErrorCode.PATH_NOT_PERMITTED });
            expect(root.resolveKey('realm')).toMatchObject({ success: true, name: 'realm' });
        });

        it('refuses an include of a wildcard prefix below a relation', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.RELATIONS, 'user_role');

            expect(scope.resolveKey('user')).toMatchObject({ success: true, name: 'user' });
            expect(scope.resolveKey('user.attributes')).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_NOT_PERMITTED });
        });

        it('throws KEY_NOT_ALLOWED for an include of a wildcard prefix under a throwing policy', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.RELATIONS, 'user', { throwOnFailure: true });

            expect(() => scope.resolveKey('attributes')).toThrow(expect.objectContaining({ code: ErrorCode.KEY_NOT_ALLOWED }));
        });
    });

    describe('fields execute', () => {
        const options = { default: [], allowed: ['id', 'name', 'attributes.*'] };

        it('never expands a wildcard entry into the projection', () => {
            expect(new Fields().execute(options).value.map((field) => field.name)).toEqual(['id', 'name']);
        });

        it('admits names below a wildcard and the prefix itself', () => {
            const output = new Fields([new Field('attributes.app.theme'), new Field('attributes'), new Field('other')]).execute(options);

            expect(output.value.map((field) => field.name)).toEqual(['attributes.app.theme', 'attributes']);
        });

        it('keeps an exclusion below a whole-prefix read only', () => {
            const read = new Fields([new Field('attributes'), new Field('attributes.salary', FieldOperator.EXCLUDE)]).execute(options);
            const none = new Fields([new Field('id'), new Field('attributes.salary', FieldOperator.EXCLUDE)]).execute(options);

            expect(read.value.map((field) => [field.name, field.operator])).toEqual([
                ['attributes', undefined],
                ['attributes.salary', FieldOperator.EXCLUDE],
            ]);
            expect(none.value.map((field) => field.name)).toEqual(['id']);
        });

        it('keeps the name suffix condition of a field', () => {
            const condition = not(eq(ITSELF, 'salary'));
            const output = new Fields([new Field('attributes', undefined, undefined, condition)]).execute(options);

            expect(output.value[0]!.nameSuffixCondition).toBe(condition);
        });

        it('composes the name suffix conditions of every occurrence of a name', () => {
            const left = not(eq(ITSELF, 'a'));
            const right = not(eq(ITSELF, 'b'));
            const fields = new Fields([
                new Field('attributes', undefined, undefined, left),
                new Field('attributes', FieldOperator.INCLUDE, undefined, right),
            ]);

            for (const output of [fields.execute(options), fields.execute({ default: [], allowed: [] })]) {
                expect(output.value.map((field) => field.name)).toEqual(['attributes']);
                expect(output.value[0]!.nameSuffixCondition).toEqual(and(left, right));
            }
        });
    });

    describe('name suffix condition', () => {
        const a = not(eq(ITSELF, 'a'));
        const b = not(startsWith(ITSELF, 'b.'));

        it('composes on merge with and(): a key is exposed only if both sides keep it', () => {
            const left = new Fields([new Field('attributes', undefined, undefined, a)]);
            const right = new Fields([new Field('attributes', undefined, undefined, b)]);
            const only = new Fields([new Field('attributes')]);

            expect(left.merge(right).value[0]!.nameSuffixCondition).toEqual(and(a, b));
            expect(only.merge(left).value[0]!.nameSuffixCondition).toBe(a);
            expect(left.merge(only).value[0]!.nameSuffixCondition).toBe(a);
            expect(left.merge(left).value[0]!.nameSuffixCondition).toBe(a);
            expect(mergeQueries(new Query({ fields: left }), new Query({ fields: right }))
                .fields.value[0]!.nameSuffixCondition).toEqual(and(a, b));
        });

        function judge(verdict: unknown, path = 'user.attributes') {
            const seen : [string, string][] = [];
            const schema = defineSchema({
                name: 'user',
                fields: {
                    allowed: ['id', 'attributes.*'],
                    validate: (name: string, _context: unknown, scope: { path: string }) => {
                        seen.push([name, scope.path]);

                        return verdict as ICondition;
                    },
                },
            });
            const conditions = new Map<string, ICondition>();
            const rejected = applyKeySchemaValidation(
                [{
                    key: 'attributes.*', 
                    path, 
                    schema: schema.fields, 
                }],
                undefined,
                {
                    throwOnFailure: false, 
                    errors: FieldsParseError, 
                    conditions, 
                },
            );

            return {
                seen, 
                conditions, 
                rejected, 
            };
        }

        it('judges a whole-prefix read under its wildcard entry, in the scope of its relation path', () => {
            expect(judge(true).seen).toEqual([['attributes.*', 'user']]);
            expect(judge(true, 'attributes').seen).toEqual([['attributes.*', '']]);
            expect(judge(false).rejected).toEqual(['user.attributes']);
        });

        it('takes a condition over ITSELF as the name suffix condition', () => {
            for (const condition of [
                not(eq(ITSELF, 'salary')),
                or(startsWith(ITSELF, 'app.'), eq(ITSELF, 'department')),
                and(),
            ]) {
                const { conditions, rejected } = judge(condition);

                expect(rejected).toEqual([]);
                expect(conditions.get('user.attributes')).toBe(condition);
            }
        });

        it('refuses a name suffix condition naming any other field than ITSELF', () => {
            for (const condition of [
                eq('realm_id', 'a'),
                and(eq(ITSELF, 'x'), eq('realm_id', 'a')),
            ]) {
                const { conditions, rejected } = judge(condition);

                expect(rejected).toEqual(['user.attributes']);
                expect(conditions.size).toBe(0);
            }
        });

        it('refuses it under throwOnFailure, sync and async', async () => {
            const schema = defineSchema({
                name: 'user',
                fields: { allowed: ['attributes.*'], validate: async () => eq('realm_id', 'a') },
            });

            await expect(applyKeySchemaValidationAsync(
                [{
                    key: 'attributes.*', 
                    path: 'attributes', 
                    schema: schema.fields, 
                }],
                undefined,
                {
                    throwOnFailure: true, 
                    errors: FieldsParseError, 
                    conditions: new Map(), 
                },
            )).rejects.toMatchObject({ code: ErrorCode.KEY_VALIDATE_REJECTED });
        });
    });
});
