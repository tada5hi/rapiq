/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '../../../src';
import {
    FiltersParseError,
    FiltersSchema,
    KeyResolutionErrorCode,
    Parameter,
    Relation,
    Relations,
    RelationsParseError,
    ResolutionScope,
    SchemaRegistry,
    SortParseError,
    defineFiltersSchema,
    defineSchema,
} from '../../../src';
import { registry } from '../../data/schema';

describe('src/schema/resolver/*.ts', () => {
    describe('schema input normalization', () => {
        it('should resolve a registry name to the parameter sub-schema', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

            expect(scope.schema).toBeInstanceOf(FiltersSchema);
            expect(scope.schema.allowed).toEqual(['id', 'name', 'email']);
            expect(scope.segment).toBeUndefined();
        });

        it('should project the sub-schema from a Schema instance', () => {
            const schema = registry.getOrFail('user');
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            expect(scope.schema).toBe(schema.filters);
        });

        it('should pass a bare sub-schema through unchanged', () => {
            const schema = defineFiltersSchema({ allowed: ['id'] });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            expect(scope.schema).toBe(schema);
        });

        it('should fall back to an empty schema for undefined input', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS);

            expect(scope.schema).toBeInstanceOf(FiltersSchema);
            expect(scope.schema.allowedIsUndefined).toBeTruthy();
        });

        it('should throw for an unknown registry name', () => {
            expect(() => ResolutionScope.for(registry, Parameter.FILTERS, 'unknown')).toThrow();
        });

        it('should produce equivalent scopes for name and instance input', () => {
            const byName = ResolutionScope.for(registry, Parameter.SORT, 'user');
            const byInstance = ResolutionScope.for(registry, Parameter.SORT, registry.getOrFail('user'));

            expect(byName.schema).toBe(byInstance.schema);
        });
    });

    describe('resolveKey (local)', () => {
        it('should resolve an allowed key', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
            const resolved = scope.resolveKey('name');

            expect(resolved.success).toBeTruthy();

            if (!resolved.success) {
                return;
            }

            expect(resolved.name).toEqual('name');
            expect(resolved.path).toEqual([]);
            expect(resolved.scope).toBe(scope);
        });

        it('should apply mapping aliases before validation', () => {
            const schema = defineFiltersSchema({
                allowed: ['id'],
                mapping: { aliasId: 'id' },
            });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);
            const resolved = scope.resolveKey('aliasId');

            expect(resolved.success).toBeTruthy();

            if (resolved.success) {
                expect(resolved.name).toEqual('id');
            }
        });

        it('should reject a key missing from the allow-list', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
            const resolved = scope.resolveKey('age');

            expect(resolved).toEqual({
                success: false,
                code: KeyResolutionErrorCode.KEY_NOT_PERMITTED,
                input: 'age',
                segment: 'age',
            });
        });

        it('should reject a syntactically invalid key under an open schema', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS);

            expect(scope.resolveKey('foo').success).toBeTruthy();
            expect(scope.resolveKey('1foo')).toEqual({
                success: false,
                code: KeyResolutionErrorCode.KEY_INVALID,
                input: '1foo',
                segment: '1foo',
            });
        });
    });

    describe('resolveKey (dotted)', () => {
        it('should walk a relation path through schemaMapping to the leaf schema', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
            const resolved = scope.resolveKey('items.id');

            expect(resolved.success).toBeTruthy();

            if (!resolved.success) {
                return;
            }

            expect(resolved.name).toEqual('id');
            expect(resolved.path).toEqual(['items']);
            expect(resolved.scope.schema.name).toEqual('item');
        });

        it('should validate the leaf against the target schema', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
            const resolved = scope.resolveKey('items.name');

            expect(resolved).toEqual({
                success: false,
                code: KeyResolutionErrorCode.KEY_NOT_PERMITTED,
                input: 'items.name',
                segment: 'name',
            });
        });

        it('should report unresolvable segments', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
            const resolved = scope.resolveKey('unknown.id');

            expect(resolved).toEqual({
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
                input: 'unknown.id',
                segment: 'unknown',
            });
        });

        it('should report segments not covered by the relations context', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user', { relations: new Relations([new Relation('realm')]) });
            const resolved = scope.resolveKey('items.id');

            expect(resolved).toEqual({
                success: false,
                code: KeyResolutionErrorCode.PATH_NOT_PERMITTED,
                input: 'items.id',
                segment: 'items',
            });
        });

        it('should permit segments covered by the relations context', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user', { relations: new Relations([new Relation('items')]) });

            expect(scope.resolveKey('items.id').success).toBeTruthy();
        });
    });

    describe('relation traversal gate (#1001)', () => {
        function buildGateRegistry(post: Record<string, any> = {}) : SchemaRegistry {
            const local = new SchemaRegistry();

            local.add(defineSchema<ObjectLiteral>({
                name: 'post',
                fields: { allowed: ['id'] },
                filters: { allowed: ['id', 'labels'] },
                sorts: { allowed: ['id'] },
                relations: { allowed: ['tags', 'cover'] },
                ...post,
            }));
            local.add(defineSchema({
                name: 'tags',
                fields: { allowed: ['id'] },
                filters: { allowed: ['id'] },
                sorts: { allowed: ['id'] },
            }));
            local.add(defineSchema({ name: 'cover', filters: { allowed: ['id'] } }));
            local.add(defineSchema({
                name: 'author',
                fields: { allowed: ['id'] },
                filters: { allowed: ['id'] },
                sorts: { allowed: ['id'] },
            }));

            return local;
        }

        const NOT_PERMITTED = {
            success: false,
            code: KeyResolutionErrorCode.PATH_NOT_PERMITTED,
            input: 'author.id',
            segment: 'author',
        };

        it('should reject a registered relation the schema does not allow, without includes', () => {
            const local = buildGateRegistry();

            expect(ResolutionScope.for(local, Parameter.FILTERS, 'post').resolveKey('author.id')).toEqual(NOT_PERMITTED);
            expect(ResolutionScope.for(local, Parameter.SORTS, 'post').resolveKey('author.id')).toEqual(NOT_PERMITTED);
            expect(ResolutionScope.for(local, Parameter.FIELDS, 'post').resolveKey('author.id')).toEqual(NOT_PERMITTED);
            expect(ResolutionScope.for(local, Parameter.FILTERS, 'post').resolveKey('tags.id').success).toBeTruthy();
        });

        it('should prefer filters.relations and sorts.relations over relations.allowed', () => {
            const local = buildGateRegistry({
                filters: { allowed: ['id'], relations: ['author'] },
                sorts: { allowed: ['id'], relations: [] },
            });

            const filters = ResolutionScope.for(local, Parameter.FILTERS, 'post');

            expect(filters.resolveKey('author.id').success).toBeTruthy();
            expect(filters.resolveKey('tags.id')).toMatchObject({ code: KeyResolutionErrorCode.PATH_NOT_PERMITTED });
            expect(ResolutionScope.for(local, Parameter.SORTS, 'post').resolveKey('tags.id'))
                .toMatchObject({ code: KeyResolutionErrorCode.PATH_NOT_PERMITTED });
            // fields have no own list: relations.allowed governs them
            expect(ResolutionScope.for(local, Parameter.FIELDS, 'post').resolveKey('author.id')).toEqual(NOT_PERMITTED);
        });

        it('should keep narrowing by an explicit relations option', () => {
            const scope = ResolutionScope.for(buildGateRegistry(), Parameter.FILTERS, 'post', { relations: new Relations([new Relation('cover')]) });

            expect(scope.resolveKey('tags.id')).toMatchObject({ code: KeyResolutionErrorCode.PATH_NOT_PERMITTED });
            expect(scope.resolveKey('cover.id').success).toBeTruthy();
        });

        it('should admit only a declared relation without a relation list, none when strict (#1106)', () => {
            const local = buildGateRegistry({ relations: {} });

            // registered under the segment's name, never declared by post
            expect(ResolutionScope.for(local, Parameter.FILTERS, 'post').resolveKey('author.id'))
                .toEqual(NOT_PERMITTED);

            const mapped = buildGateRegistry({ relations: {}, schemaMapping: { writer: 'author' } });

            expect(ResolutionScope.for(mapped, Parameter.FILTERS, 'post').resolveKey('writer.id').success).toBeTruthy();
            expect(ResolutionScope.for(mapped, Parameter.FILTERS, 'post', { strict: true }).resolveKey('writer.id'))
                .toEqual({
                    ...NOT_PERMITTED, 
                    input: 'writer.id', 
                    segment: 'writer', 
                });

            // a dotted allow-list entry names the hop it passes through
            const listed = buildGateRegistry({ relations: {}, filters: { allowed: ['id', 'author.id'] } });

            expect(ResolutionScope.for(listed, Parameter.FILTERS, 'post').resolveKey('author.id').success).toBeTruthy();
            expect(ResolutionScope.for(listed, Parameter.SORTS, 'post').resolveKey('author.id')).toEqual(NOT_PERMITTED);

            // the root entry names every hop of its path, the nested one too
            const nested = buildGateRegistry({ relations: {}, filters: { allowed: ['author.cover.id'] } });

            expect(ResolutionScope.for(nested, Parameter.FILTERS, 'post').resolveKey('author.cover.id').success).toBeTruthy();
            expect(ResolutionScope.for(nested, Parameter.FILTERS, 'post').resolveKey('author.tags.id').success).toBeFalsy();

            // an entry of a schema a hop reached names the hops below it too
            const intermediate = buildGateRegistry({ relations: {}, schemaMapping: { author: 'author' } });

            intermediate.add(defineSchema({ name: 'author', filters: { allowed: ['id', 'cover.tags.id'] } }));
            intermediate.add(defineSchema({ name: 'cover', filters: { allowed: ['id'] } }));

            expect(ResolutionScope.for(intermediate, Parameter.FILTERS, 'post').resolveKey('author.cover.tags.id').success).toBeTruthy();
            expect(ResolutionScope.for(intermediate, Parameter.FILTERS, 'post').resolveKey('author.cover.author.id').success).toBeFalsy();
        });

        it('should answer an optional descent into a non-relation with a bare verdict', () => {
            const scope = ResolutionScope.for(buildGateRegistry(), Parameter.FILTERS, 'post', { throwOnFailure: true });

            // an array operator on a JSON array column: no schema is an answer
            expect(scope.descend('labels', { optional: true })).toEqual({
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
                input: 'labels',
                segment: 'labels',
            });
            // a registered relation the schema does not allow is a violation
            expect(() => scope.descend('author', { optional: true })).toThrow(FiltersParseError);
        });

        it('should never gate a plain leaf whose name matches a registered schema', () => {
            const local = buildGateRegistry({ filters: { allowed: ['author'] } });
            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'post', { throwOnFailure: true });

            // a scalar comparison: the resolver does not see the operator
            expect(scope.resolveKey('author').success).toBeTruthy();
        });

        it('should gate an array-operator relation target by the same list', () => {
            const local = buildGateRegistry({ filters: {} });
            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'post');

            expect(scope.checkRelationTarget('author')).toEqual({
                success: false,
                code: KeyResolutionErrorCode.PATH_NOT_PERMITTED,
                input: 'author',
                segment: 'author',
            });
            expect(scope.checkRelationTarget('tags')).toBeUndefined();
            // not a relation (e.g. a JSON array column): nothing to gate
            expect(scope.checkRelationTarget('labels')).toBeUndefined();

            const throwing = ResolutionScope.for(local, Parameter.FILTERS, 'post', { throwOnFailure: true });

            expect(() => throwing.checkRelationTarget('author')).toThrow(FiltersParseError);
        });

        it('should treat an identity schemaMapping entry as a relation declaration', () => {
            const local = new SchemaRegistry();

            local.add(defineSchema({
                name: 'post',
                filters: {},
                relations: { allowed: [] },
                // `writer` is not registered: only the mapping declares it
                schemaMapping: { writer: 'writer' },
            }));

            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'post');

            expect(scope.checkRelationTarget('writer')).toEqual({
                success: false,
                code: KeyResolutionErrorCode.PATH_NOT_PERMITTED,
                input: 'writer',
                segment: 'writer',
            });
            // declared nowhere: a JSON array column, nothing to gate
            expect(scope.checkRelationTarget('notes')).toBeUndefined();
        });

        it('should apply an explicit relations option to an array-operator target', () => {
            const local = buildGateRegistry({ filters: {} });
            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'post', { relations: new Relations([new Relation('cover')]) });

            // allowed by the schema, but narrowed away by the explicit option
            expect(scope.checkRelationTarget('tags')).toEqual({
                success: false,
                code: KeyResolutionErrorCode.PATH_NOT_PERMITTED,
                input: 'tags',
                segment: 'tags',
            });
            expect(scope.checkRelationTarget('cover')).toBeUndefined();
        });
    });

    describe('failure policy', () => {
        it('should throw when the schema sets throwOnFailure', () => {
            const schema = defineFiltersSchema({
                allowed: ['id'],
                throwOnFailure: true,
            });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            expect(() => scope.resolveKey('bar')).toThrow(FiltersParseError);
            expect(() => scope.resolveKey('bar')).toThrow('The key bar is not permitted.');
        });

        it('should let a context override take precedence over the schema setting', () => {
            const schema = defineFiltersSchema({
                allowed: ['id'],
                throwOnFailure: true,
            });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema, { throwOnFailure: false });

            expect(scope.resolveKey('bar').success).toBeFalsy();
        });

        it('should throw the parameter error class', () => {
            const scope = ResolutionScope.for(registry, Parameter.SORT, 'user', { throwOnFailure: true });

            expect(() => scope.resolveKey('bar')).toThrow(SortParseError);
        });

        it('should throw the parameter error class for relation path failures', () => {
            const scope = ResolutionScope.for(registry, Parameter.SORT, 'user', {
                relations: new Relations([new Relation('realm')]),
                throwOnFailure: true,
            });

            expect(() => scope.descend('items')).toThrow(SortParseError);
            expect(() => scope.descend('items')).toThrow('The key path items is not permitted.');
        });

        it('should inherit the policy override through descend', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user', { throwOnFailure: true });

            const child = scope.descend('items');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (child instanceof ResolutionScope) {
                expect(() => child.resolveKey('bar')).toThrow(FiltersParseError);
            }
        });
    });

    describe('descend', () => {
        it('should resolve the child schema and extract the relations sub-tree', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user', {
                relations: new Relations([
                    new Relation('items'),
                    new Relation('items.realm'),
                ]),
            });

            const child = scope.descend('items');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (!(child instanceof ResolutionScope)) {
                return;
            }

            expect(child.segment).toEqual('items');
            expect(child.schema.name).toEqual('item');
            expect(child.relations).toBeDefined();
            expect(child.relations!.value.map((el) => el.name)).toEqual(['realm']);
        });

        it('should apply mapping aliases to relation segments', () => {
            const scope = ResolutionScope.for(registry, Parameter.RELATIONS, 'user');

            const child = scope.descend('abc');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (!(child instanceof ResolutionScope)) {
                return;
            }

            expect(child.segment).toEqual('items');
            expect(child.schema.name).toEqual('item');
        });

        it('should honor schemaMapping of an unregistered schema instance', () => {
            const schema = defineSchema({
                filters: { allowed: ['id'] },
                schemaMapping: { stuff: 'item' },
            });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            const child = scope.descend('stuff');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (child instanceof ResolutionScope) {
                expect(child.schema.name).toEqual('item');
            }
        });

        it('should reject relation segments outside the relations allow-list', () => {
            const scope = ResolutionScope.for(registry, Parameter.RELATIONS, 'user');

            expect(scope.descend('foo')).toEqual({
                success: false,
                code: KeyResolutionErrorCode.PATH_NOT_PERMITTED,
                input: 'foo',
                segment: 'foo',
            });
        });

        it('should descend into an unbound scope for unresolvable relations segments', () => {
            const local = new SchemaRegistry();
            const schema = defineSchema({ relations: { allowed: ['foo'] } });
            const scope = ResolutionScope.for(local, Parameter.RELATIONS, schema);

            const child = scope.descend('foo');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (child instanceof ResolutionScope) {
                expect(child.schema.allowed).toBeUndefined();
            }
        });

        it('should fail for unresolvable segments of a bound schema', () => {
            const local = new SchemaRegistry();
            const schema = defineSchema({
                name: 'foo',
                sort: { allowed: ['id'] },
            });
            const scope = ResolutionScope.for(local, Parameter.SORT, schema);

            expect(scope.descend('bar')).toEqual({
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
                input: 'bar',
                segment: 'bar',
            });
        });

        it('should descend an unbound scope without traversal constraints', () => {
            const local = new SchemaRegistry();
            const scope = ResolutionScope.for(local, Parameter.FIELDS);

            const child = scope.descend('realm');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (!(child instanceof ResolutionScope)) {
                return;
            }

            expect(child.schema.allowedIsUndefined).toBeTruthy();
            expect(child.resolveKey('name').success).toBeTruthy();
        });

        it('should resolve traversal from a named bare sub-schema via the registry', () => {
            const schema = registry.getOrFail('user').filters;
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            const child = scope.descend('items');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (child instanceof ResolutionScope) {
                // resolved through the user schema's schemaMapping
                expect(child.schema.name).toEqual('item');
            }
        });
    });

    describe('multi-segment aliases', () => {
        it('should expand a dotted mapping target in resolveKey', () => {
            const schema = defineSchema({
                filters: {
                    allowed: ['id'],
                    mapping: { realmName: 'realm.name' },
                },
                relations: { allowed: ['realm'] },
            });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            const resolved = scope.resolveKey('realmName');

            expect(resolved.success).toBeTruthy();

            if (!resolved.success) {
                return;
            }

            expect(resolved.name).toEqual('name');
            expect(resolved.path).toEqual(['realm']);
            expect(resolved.scope.schema.name).toEqual('realm');
        });

        it('should leave the segments below an aliased head to the related schema', () => {
            const local = new SchemaRegistry();

            local.add(defineSchema({
                name: 'user',
                filters: { mapping: { owner: 'items', alias: 'secret' } },
                schemaMapping: { items: 'item' },
            }));
            local.add(defineSchema({
                name: 'item',
                filters: { allowed: ['id', 'alias'] },
            }));

            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'user');

            // `alias` sits in the item scope: the user schema's alias of
            // the same name must not rewrite it, as it does not through a
            // relation group (descend, then resolve).
            const resolved = scope.resolveKey('owner.alias');

            expect(resolved.success).toBeTruthy();

            if (!resolved.success) {
                return;
            }

            expect(resolved.name).toEqual('alias');
            expect(resolved.path).toEqual(['items']);

            const child = scope.descend('owner');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (child instanceof ResolutionScope) {
                expect(child.resolveKey('alias')).toMatchObject({ success: true, name: 'alias' });
            }
        });

        it('should prefer the longest aliased head', () => {
            const local = new SchemaRegistry();

            local.add(defineSchema({
                name: 'user',
                filters: { mapping: { owner: 'items', 'owner.tag': 'realm.name' } },
                schemaMapping: { items: 'item', realm: 'realm' },
            }));
            local.add(defineSchema({ name: 'item' }));
            local.add(defineSchema({ name: 'realm' }));

            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'user');

            expect(scope.resolveKey('owner.tag')).toMatchObject({
                success: true,
                path: ['realm'],
                name: 'name',
            });
            expect(scope.resolveKey('owner.id')).toMatchObject({
                success: true,
                path: ['items'],
                name: 'id',
            });
        });

        it('should walk every segment of a dotted mapping target in descend', () => {
            const schema = defineSchema({
                relations: {
                    allowed: ['items', 'items.realm'],
                    mapping: { abc: 'items.realm' },
                },
                schemaMapping: { items: 'item' },
            });
            const scope = ResolutionScope.for(registry, Parameter.RELATIONS, schema);

            const child = scope.descend('abc');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (!(child instanceof ResolutionScope)) {
                return;
            }

            expect(child.segment).toEqual('items.realm');
            expect(child.schema.name).toEqual('realm');
        });

        it('should bound cyclic mapping expansion instead of recursing forever', () => {
            const local = new SchemaRegistry();

            local.add(defineSchema({
                name: 'user',
                filters: {
                    allowed: ['id'],
                    mapping: { p: 'parent.p' },
                },
                schemaMapping: { parent: 'user' },
            }));

            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'user');

            const resolved = scope.resolveKey('p');

            expect(resolved.success).toBeFalsy();

            if (!resolved.success) {
                expect(resolved.code).toEqual(KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE);
            }
        });

        it('should resolve dotted relation keys per level', () => {
            const scope = ResolutionScope.for(registry, Parameter.RELATIONS, 'user');

            const resolved = scope.resolveKey('items.realm');

            expect(resolved.success).toBeTruthy();

            if (!resolved.success) {
                return;
            }

            expect(resolved.name).toEqual('realm');
            expect(resolved.path).toEqual(['items']);
            expect(resolved.scope.schema.name).toEqual('item');
        });
    });

    describe('strict mode', () => {
        it('should reject filter keys when no allow-list is declared', () => {
            const schema = defineFiltersSchema({ strict: true });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            expect(scope.resolveKey('foo')).toEqual({
                success: false,
                code: KeyResolutionErrorCode.KEY_NOT_PERMITTED,
                input: 'foo',
                segment: 'foo',
            });
        });

        it('should not change validation when an allow-list is declared', () => {
            const schema = defineFiltersSchema({
                allowed: ['id'],
                strict: true,
            });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            expect(scope.resolveKey('id').success).toBeTruthy();
            expect(scope.resolveKey('foo').success).toBeFalsy();
        });

        it('should keep fields open when a default list is declared', () => {
            const schema = defineSchema({
                strict: true,
                fields: { default: ['id', 'name'] },
            });
            const scope = ResolutionScope.for(registry, Parameter.FIELDS, schema);

            expect(scope.resolveKey('name').success).toBeTruthy();
            expect(scope.resolveKey('email').success).toBeFalsy();
        });

        it('should reject field keys when neither allowed nor default is declared', () => {
            const schema = defineSchema({
                strict: true,
                fields: {},
            });
            const scope = ResolutionScope.for(registry, Parameter.FIELDS, schema);

            const resolved = scope.resolveKey('name');

            expect(resolved.success).toBeFalsy();

            if (!resolved.success) {
                expect(resolved.code).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
            }
        });

        it('should keep sort open for keys derived from the default', () => {
            const schema = defineSchema({
                strict: true,
                sort: { default: { name: 'DESC' } },
            });
            const scope = ResolutionScope.for(registry, Parameter.SORT, schema);

            expect(scope.resolveKey('name').success).toBeTruthy();
            expect(scope.resolveKey('id').success).toBeFalsy();
        });

        it('should reject relation keys and segments when no allow-list is declared', () => {
            const schema = defineSchema({
                strict: true,
                relations: {},
            });
            const scope = ResolutionScope.for(registry, Parameter.RELATIONS, schema);

            const resolved = scope.resolveKey('realm');

            expect(resolved.success).toBeFalsy();

            if (!resolved.success) {
                expect(resolved.code).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
            }

            const child = scope.descend('realm');

            expect(child).toEqual({
                success: false,
                code: KeyResolutionErrorCode.PATH_NOT_PERMITTED,
                input: 'realm',
                segment: 'realm',
            });
        });

        it('should constrain an unbound scope through the context override', () => {
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, undefined, { strict: true });

            expect(scope.resolveKey('foo').success).toBeFalsy();
        });

        it('should let the context override take precedence over the schema setting', () => {
            const schema = defineFiltersSchema({ strict: true });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema, { strict: false });

            expect(scope.resolveKey('foo').success).toBeTruthy();
        });

        it('should inherit the context override through descend', () => {
            const local = new SchemaRegistry();
            const scope = ResolutionScope.for(local, Parameter.FILTERS, undefined, { strict: true });

            const child = scope.descend('realm');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (child instanceof ResolutionScope) {
                expect(child.resolveKey('name').success).toBeFalsy();
            }
        });

        it('should combine with throwOnFailure', () => {
            const schema = defineFiltersSchema({
                strict: true,
                throwOnFailure: true,
            });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            expect(() => scope.resolveKey('foo')).toThrow(FiltersParseError);
            expect(() => scope.resolveKey('foo')).toThrow('The key foo is not permitted.');
        });

        it('should throw a permission error for strict relation segments', () => {
            const schema = defineSchema({
                strict: true,
                throwOnFailure: true,
                relations: {},
            });
            const scope = ResolutionScope.for(registry, Parameter.RELATIONS, schema);

            expect(() => scope.descend('realm')).toThrow(RelationsParseError);
            expect(() => scope.descend('realm')).toThrow('The key path realm is not permitted.');
        });
    });

    describe('failure policy (inheritance & overrides)', () => {
        it('should apply the child schema failure policy when no override is set', () => {
            const local = new SchemaRegistry();

            local.add(defineSchema({
                name: 'parent',
                filters: { allowed: ['id'] },
                schemaMapping: { kid: 'kiddo' },
            }));
            local.add(defineSchema({
                name: 'kiddo',
                throwOnFailure: true,
                filters: { allowed: ['id'] },
            }));

            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'parent');

            expect(scope.resolveKey('bar').success).toBeFalsy();

            const child = scope.descend('kid');

            expect(child).toBeInstanceOf(ResolutionScope);

            if (child instanceof ResolutionScope) {
                expect(() => child.resolveKey('bar')).toThrow(FiltersParseError);
            }
        });

        it('should throw as the parameter it resolves for', () => {
            const schema = defineFiltersSchema({
                allowed: ['id'],
                throwOnFailure: true,
            });
            const scope = ResolutionScope.for(registry, Parameter.FILTERS, schema);

            // the class follows from the parameter, so it is not something a
            // caller threads through every descent
            expect(() => scope.resolveKey('bar')).toThrow(FiltersParseError);
        });
    });
});
