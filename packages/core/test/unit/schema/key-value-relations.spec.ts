/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Parameter,
    ResolutionScope,
    SchemaRegistry,
    defineRelationsSchema,
    defineSchema,
} from '../../../src';
import type { ParseError, PendingKeyValidation } from '../../../src';

function buildRegistry(options: { strict?: boolean } = {}) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        strict: options.strict,
        fields: { allowed: ['id', 'name'] },
        filters: { allowed: ['id', 'name'] },
        sorts: { allowed: ['id'] },
        relations: {
            allowed: ['realm', 'attributes'],
            keyValue: ['attributes'],
        },
    }));
    registry.add(defineSchema({
        name: 'realm',
        filters: { allowed: ['id', 'name'] },
        relations: { allowed: ['owner'] },
    }));

    return registry;
}

function keyed(sink: PendingKeyValidation[]) : Array<{ key: string, path: string }> {
    return sink.map((entry) => ({ key: entry.key, path: entry.path }));
}

describe('key-value relations', () => {
    describe('declaration', () => {
        it('exposes the keyValue list and answers isKeyValue', () => {
            const schema = defineRelationsSchema({ allowed: ['attributes'], keyValue: ['attributes'] });

            expect(schema.keyValue).toEqual(['attributes']);
            expect(schema.isKeyValue('attributes')).toBe(true);
            expect(schema.isKeyValue('realm')).toBe(false);
        });

        it('has no keyValue list when none is declared', () => {
            const schema = defineRelationsSchema({ allowed: ['realm'] });

            expect(schema.keyValue).toBeUndefined();
            expect(schema.isKeyValue('realm')).toBe(false);
        });

        it('describes the keyValue list, omitting key-value relations from the schema targets', () => {
            const registry = buildRegistry();
            const output = registry.getOrFail('user').describe();

            expect(output.relations).toEqual({
                allowed: ['realm', 'attributes'],
                default: null,
                keyValue: ['attributes'],
                schemas: { realm: 'realm' },
            });
        });

        it('describes an undeclared keyValue list as null', () => {
            const output = defineSchema({ relations: { allowed: ['realm'] } }).describe();

            expect(output.relations?.keyValue).toBeNull();
        });

        it('clones the keyValue list in the description', () => {
            const schema = defineRelationsSchema({ allowed: ['attributes'], keyValue: ['attributes'] });
            const output = schema.describe();

            output.keyValue?.push('other');

            expect(schema.keyValue).toEqual(['attributes']);
        });
    });

    describe('resolution scope', () => {
        it('answers isKeyValueRelation on the root scope', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            expect(scope.isKeyValueRelation('attributes')).toBe(true);
            expect(scope.isKeyValueRelation('realm')).toBe(false);
            expect(scope.isKeyValueRelation('name')).toBe(false);
        });

        it('resolves the rest of the key as one free-form name, dots included', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            const resolved = scope.resolveKey('attributes.app.theme');

            expect(resolved).toMatchObject({
                success: true,
                path: ['attributes'],
                name: 'app.theme',
            });
        });

        it('resolves a single-segment key', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FIELDS, 'user');

            expect(scope.resolveKey('attributes.department')).toMatchObject({
                success: true,
                path: ['attributes'],
                name: 'department',
            });
        });

        it('resolves under a strict schema', () => {
            const scope = ResolutionScope.for(buildRegistry({ strict: true }), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.app.theme')).toMatchObject({
                success: true,
                path: ['attributes'],
                name: 'app.theme',
            });
        });

        it('refuses an empty key', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.')).toMatchObject({
                success: false,
                code: 'keyInvalid',
            });
        });

        it('refuses an empty or invalid segment', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.app..theme')).toMatchObject({ success: false, code: 'keyInvalid' });
            expect(scope.resolveKey('attributes.app.')).toMatchObject({ success: false, code: 'keyInvalid' });
            expect(scope.resolveKey('attributes.a b')).toMatchObject({ success: false, code: 'keyInvalid' });
        });

        it('resolves a key segment with a dash, a colon or a leading digit', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            for (const name of ['app-theme', '2fa', 'oidc:sub', 'x-request-id', 'app.oidc:sub', '_a-1']) {
                expect(scope.resolveKey(`attributes.${name}`)).toMatchObject({
                    success: true,
                    path: ['attributes'],
                    name,
                });
            }
        });

        it('refuses a key segment starting or ending with a dash or a colon', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            for (const name of ['-a', 'a-', ':a', 'a:', 'a.-b', 'a/b', 'a$b']) {
                expect(scope.resolveKey(`attributes.${name}`)).toMatchObject({ success: false, code: 'keyInvalid' });
            }
        });

        it('refuses a reserved property name as a key segment', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            for (const key of [
                'attributes.__proto__',
                'attributes.constructor',
                'attributes.prototype',
                'attributes.a.constructor',
                'attributes.__proto__.a',
            ]) {
                expect(scope.resolveKey(key)).toMatchObject({ success: false, code: 'keyInvalid' });
            }
        });

        it('keeps a key segment that merely contains a reserved name', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.constructors')).toMatchObject({
                success: true,
                name: 'constructors',
            });
        });

        it('throws keyInvalid under a throwing policy', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user', { throwOnFailure: true });

            try {
                scope.resolveKey('attributes.');
                expect.unreachable('resolveKey did not throw');
            } catch (e) {
                expect((e as ParseError).code).toBe(ErrorCode.KEY_INVALID);
            }
        });

        it('refuses a key-value key for the sorts parameter', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.SORTS, 'user');

            expect(scope.resolveKey('attributes.app.theme')).toMatchObject({
                success: false,
                code: 'keyNotPermitted',
            });
        });

        it('throws KEY_NOT_ALLOWED for a key-value sort under a throwing policy', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.SORTS, 'user', { throwOnFailure: true });

            try {
                scope.resolveKey('attributes.department');
                expect.unreachable('resolveKey did not throw');
            } catch (e) {
                expect((e as ParseError).code).toBe(ErrorCode.KEY_NOT_ALLOWED);
            }
        });

        it('refuses a relation below a key-value relation', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.RELATIONS, 'user');

            const child = scope.descend('attributes');

            expect(child).toBeInstanceOf(ResolutionScope);

            const keyValueRelationScope = child as ResolutionScope<'relations'>;

            expect(keyValueRelationScope.resolveKey('department')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
            expect(keyValueRelationScope.descend('department')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
        });

        it('refuses a dotted include below a key-value relation', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.RELATIONS, 'user');

            expect(scope.resolveKey('attributes.department')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
        });

        it('refuses the bare key-value relation name outside the relations parameter', () => {
            // open allow-lists: the bare name must not pass as a column
            // and address the whole map around the key gate.
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            for (const parameter of [Parameter.FIELDS, Parameter.FILTERS, Parameter.SORTS]) {
                const scope = ResolutionScope.for(registry, parameter, 'user');

                expect(scope.resolveKey('attributes')).toMatchObject({
                    success: false,
                    code: 'keyNotPermitted',
                });
                expect(scope.resolveKey('attributes.department').success).toBe(parameter !== Parameter.SORTS);
            }
        });

        it('keeps the include of the key-value relation itself', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.RELATIONS, 'user');

            expect(scope.resolveKey('attributes')).toMatchObject({
                success: true,
                path: [],
                name: 'attributes',
            });
        });

        it('refuses a further descent from a key-value filters scope', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');
            const child = scope.descend('attributes') as ResolutionScope<'filters'>;

            expect(child).toBeInstanceOf(ResolutionScope);
            expect(child.descend('app')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
        });

        it('refuses an array operator target on the key-value relation or a key below it', () => {
            // no filters allow-list: the key-value check alone refuses the target.
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes', 'attributes', { relationTarget: true })).toMatchObject({
                success: false,
                code: 'keyNotPermitted',
            });
            expect(scope.resolveKey('attributes.tags', 'attributes.tags', { relationTarget: true })).toMatchObject({
                success: false,
                code: 'keyNotPermitted',
            });
            expect(scope.descendElement('attributes')).toMatchObject({
                success: false,
                code: 'keyNotPermitted',
            });
        });

        it('applies the relation policy to the key-value relation', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                filters: { allowed: ['id'], relations: [] },
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.department')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
        });

        it('records the key-value relation obligation into the sink', () => {
            const sink : PendingKeyValidation[] = [];
            const registry = buildRegistry();
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user', { obligationSink: sink });

            const resolved = scope.resolveKey('attributes.app.theme');

            expect(resolved.success).toBe(true);
            expect(keyed(sink)).toEqual([{ key: 'attributes', path: 'attributes' }]);
            expect(sink[0]?.schema).toBe(registry.getOrFail('user').relations);
        });

        it('keeps an ordinary relation traversal unchanged', () => {
            const sink : PendingKeyValidation[] = [];
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user', { obligationSink: sink });

            expect(scope.resolveKey('realm.name')).toMatchObject({
                success: true,
                path: ['realm'],
                name: 'name',
            });
            expect(scope.resolveKey('realm.owner.id')).toMatchObject({
                success: false,
                code: 'schemaUnresolvable',
            });
            expect(keyed(sink)).toEqual([{ key: 'realm', path: 'realm' }]);
        });

        it('treats a keyValue declaration on a non-root schema as no key-value relation', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                relations: { allowed: ['realm'] },
            }));
            registry.add(defineSchema({
                name: 'realm',
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

            expect(scope.resolveKey('realm.attributes.department')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
        });
    });

    describe('mapping', () => {
        function buildMappedRegistry() : SchemaRegistry {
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
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));
            registry.add(defineSchema({
                name: 'app',
                fields: { allowed: ['salary'] },
                filters: { allowed: ['salary'] },
            }));

            return registry;
        }

        it('refuses a mapped dotted descent from a key-value scope into a registered schema', () => {
            const registry = buildMappedRegistry();

            for (const parameter of [Parameter.FIELDS, Parameter.FILTERS] as const) {
                const scope = ResolutionScope.for(registry, parameter, 'user');

                expect(scope.descend('custom')).toMatchObject({
                    success: false,
                    code: 'pathNotPermitted',
                });
            }
        });

        it('keeps the key-value suffix literal while aliasing the root field', () => {
            const scope = ResolutionScope.for(buildMappedRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.app.theme')).toMatchObject({
                success: true,
                path: ['attributes'],
                name: 'app.theme',
            });
            expect(scope.resolveKey('theme')).toMatchObject({
                success: true,
                path: [],
                name: 'title',
            });
        });

        it('resolves an alias whose target points into a key-value relation', () => {
            const scope = ResolutionScope.for(buildMappedRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('dept')).toMatchObject({
                success: true,
                path: ['attributes'],
                name: 'department',
            });
            expect(scope.resolveKey('custom.theme')).toMatchObject({
                success: true,
                path: ['attributes'],
                name: 'app.theme',
            });
        });
    });

    describe('non-root position', () => {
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
                sorts: { allowed: ['name', 'value'] },
            }));
            registry.add(defineSchema({
                name: 'user_role',
                fields: { allowed: ['id'] },
                filters: { allowed: ['id'] },
                sorts: { allowed: ['id'] },
                relations: { allowed: ['user', 'user.attributes'] },
                schemaMapping: { user: 'user' },
            }));

            return registry;
        }

        it('refuses the include of a key-value relation below the root', () => {
            const scope = ResolutionScope.for(buildNestedRegistry(), Parameter.RELATIONS, 'user_role');

            expect(scope.resolveKey('user.attributes')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
            expect(scope.resolveKey('user')).toMatchObject({ success: true });
        });

        it('refuses a filter through a key-value relation below the root', () => {
            const scope = ResolutionScope.for(buildNestedRegistry(), Parameter.FILTERS, 'user_role');

            expect(scope.resolveKey('user.attributes.name')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
        });

        it('refuses a fieldset and a sort through a key-value relation below the root', () => {
            const registry = buildNestedRegistry();

            expect(ResolutionScope.for(registry, Parameter.FIELDS, 'user_role').descend('user.attributes')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
            expect(ResolutionScope.for(registry, Parameter.SORTS, 'user_role').resolveKey('user.attributes.name')).toMatchObject({
                success: false,
                code: 'pathNotPermitted',
            });
        });

        it('throws KEY_PATH_NOT_ALLOWED under a throwing policy', () => {
            const scope = ResolutionScope.for(buildNestedRegistry(), Parameter.FILTERS, 'user_role', { throwOnFailure: true });

            try {
                scope.resolveKey('user.attributes.value');
                expect.unreachable('resolveKey did not throw');
            } catch (e) {
                expect((e as ParseError).code).toBe(ErrorCode.KEY_PATH_NOT_ALLOWED);
            }
        });
    });

    describe('bare key-value sort key', () => {
        it('refuses the key-value relation name as a sort key', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            const scope = ResolutionScope.for(registry, Parameter.SORTS, 'user');

            expect(scope.resolveKey('attributes')).toMatchObject({
                success: false,
                code: 'keyNotPermitted',
            });
            expect(scope.resolveKey('name')).toMatchObject({ success: true });
        });

        it('throws KEY_NOT_ALLOWED for a bare key-value sort key under a throwing policy', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            const scope = ResolutionScope.for(registry, Parameter.SORTS, 'user', { throwOnFailure: true });

            try {
                scope.resolveKey('attributes');
                expect.unreachable('resolveKey did not throw');
            } catch (e) {
                expect((e as ParseError).code).toBe(ErrorCode.KEY_NOT_ALLOWED);
            }
        });
    });
});
