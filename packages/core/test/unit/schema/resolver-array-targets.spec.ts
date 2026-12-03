/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { PendingKeyValidation } from '../../../src';
import {
    ErrorCode,
    FiltersParseError,
    KeyResolutionErrorCode,
    MAX_TRAVERSAL_DEPTH,
    Parameter,
    ResolutionScope,
    SchemaError,
    SchemaRegistry,
    defineFiltersSchema,
    defineSchema,
} from '../../../src';

function buildRegistry(filters: Record<string, any> = {}, post: Record<string, any> = {}) : SchemaRegistry {
    const local = new SchemaRegistry();

    local.add(defineSchema({
        name: 'post',
        filters: {
            allowed: ['id', 'slug', 'tags', 'author'],
            ...filters,
        },
        relations: { allowed: ['postTags'] },
        ...post,
    }));
    local.add(defineSchema({
        name: 'postTags',
        filters: { allowed: ['id', 'name'], relations: [] },
        schemaMapping: { post: 'post_ref' },
    }));
    local.add(defineSchema({
        name: 'post_ref',
        filters: { allowed: ['status'] },
    }));
    local.add(defineSchema({
        name: 'author',
        filters: { allowed: ['userId'] },
    }));

    return local;
}

const KEY_NOT_PERMITTED = (name: string) => ({
    success: false,
    code: KeyResolutionErrorCode.KEY_NOT_PERMITTED,
    input: name,
    segment: name,
});

describe('src/schema/resolver/module.ts (array operator targets, #1005)', () => {
    describe('checkArrayTarget', () => {
        it('should permit a non-relation target when arrays is undeclared', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'post');

            expect(scope.checkArrayTarget('id')).toBeUndefined();
        });

        it('should refuse a non-relation target under a strict scope when arrays is undeclared', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'post', { strict: true });

            expect(scope.checkArrayTarget('id')).toEqual(KEY_NOT_PERMITTED('id'));
        });

        it('should permit only the declared array columns', () => {
            const scope = ResolutionScope.for(buildRegistry({ arrays: ['tags'] }), Parameter.FILTERS, 'post');

            expect(scope.checkArrayTarget('id')).toEqual(KEY_NOT_PERMITTED('id'));
            expect(scope.checkArrayTarget('tags')).toBeUndefined();
        });

        it('should refuse every non-relation target for an empty arrays list', () => {
            const scope = ResolutionScope.for(buildRegistry({ arrays: [] }), Parameter.FILTERS, 'post');

            expect(scope.checkArrayTarget('id')).toEqual(KEY_NOT_PERMITTED('id'));
            expect(scope.checkArrayTarget('tags')).toEqual(KEY_NOT_PERMITTED('tags'));
        });

        it('should leave a relation target to checkRelationTarget', () => {
            const scope = ResolutionScope.for(buildRegistry({ arrays: [] }), Parameter.FILTERS, 'post');

            expect(scope.checkArrayTarget('postTags')).toBeUndefined();
        });

        it('should throw under a throwing policy', () => {
            const scope = ResolutionScope.for(buildRegistry({ arrays: [] }), Parameter.FILTERS, 'post', { throwOnFailure: true });

            expect(() => scope.checkArrayTarget('id')).toThrow(FiltersParseError);
        });

        it('should permit everything on an unbound scope', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, undefined, { strict: true });

            expect(scope.checkArrayTarget('id')).toBeUndefined();
        });

        it('should gate an array-operator target in resolveKey', () => {
            const scope = ResolutionScope.for(buildRegistry({ arrays: [] }), Parameter.FILTERS, 'post');

            expect(scope.resolveKey('id', 'id', { relationTarget: true })).toEqual(KEY_NOT_PERMITTED('id'));
            // a scalar comparison is never an array-operator target
            expect(scope.resolveKey('id').success).toBeTruthy();
        });
    });

    describe('descendElement', () => {
        it('should resolve a dotted interior key as an opaque element path', () => {
            const obligationSink : PendingKeyValidation[] = [];
            const scope = ResolutionScope.for(buildRegistry({ arrays: ['id'] }), Parameter.FILTERS, 'post', {
                throwOnFailure: true,
                obligationSink,
            });

            const interior = scope.descendElement('id');

            expect(interior).toBeInstanceOf(ResolutionScope);

            const resolved = (interior as ResolutionScope<'filters'>).resolveKey('author.userId');

            expect(resolved).toMatchObject({
                success: true,
                path: [],
                name: 'author.userId',
            });
            expect(obligationSink).toEqual([]);
        });

        it('should refuse an invalid identifier inside an element scope', () => {
            const scope = ResolutionScope.for(buildRegistry({ arrays: ['id'] }), Parameter.FILTERS, 'post');
            const interior = scope.descendElement('id') as ResolutionScope<'filters'>;

            expect(interior.resolveKey('author.1x')).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.KEY_INVALID,
            });
        });

        it('should keep element scopes at every nesting depth', () => {
            const scope = ResolutionScope.for(buildRegistry({ arrays: ['tags'] }), Parameter.FILTERS, 'post');
            const interior = scope.descendElement('tags') as ResolutionScope<'filters'>;
            const nested = interior.descendElement('author') as ResolutionScope<'filters'>;

            expect(nested.resolveKey('userId.x')).toMatchObject({
                success: true,
                path: [],
                name: 'userId.x',
            });
            expect(nested.checkArrayTarget('anything')).toBeUndefined();

            const itself = ResolutionScope.forElement(interior);

            expect(itself.resolveKey('author.userId')).toMatchObject({ success: true, name: 'author.userId' });
        });

        it('should refuse a dotted interior key on a target arrays does not declare', () => {
            // the target may be a relation the schema never declared: the
            // SQL backends would join every dotted interior key from it.
            const obligationSink : PendingKeyValidation[] = [];
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'post', { obligationSink });
            const interior = scope.descendElement('tags') as ResolutionScope<'filters'>;

            expect(interior.resolveKey('name').success).toBeTruthy();
            expect(interior.resolveKey('author.userId')).toEqual({
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
                input: 'author.userId',
                segment: 'author',
            });
            expect(interior.resolveKey('author', 'author', { relationTarget: true })).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
            });
            expect(obligationSink).toEqual([]);
        });

        it('should keep the opaque element interior for an unbound scope', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS);
            const interior = scope.descendElement('tags') as ResolutionScope<'filters'>;

            expect(interior.resolveKey('author.userId')).toMatchObject({ success: true, name: 'author.userId' });
        });

        it('should bind a relation target to its schema and gate every hop', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'post');
            const interior = scope.descendElement('postTags') as ResolutionScope<'filters'>;

            expect(interior.resolveKey('id').success).toBeTruthy();
            expect(interior.resolveKey('post.status')).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.PATH_NOT_PERMITTED,
            });
        });

        it('should keep single-segment keys but refuse dotted ones inside a declared but unregistered relation', () => {
            const local = buildRegistry({}, { relations: { allowed: ['postTags', 'comments'] } });
            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'post');
            const interior = scope.descendElement('comments') as ResolutionScope<'filters'>;

            expect(interior.resolveKey('body')).toMatchObject({
                success: true,
                path: [],
                name: 'body',
            });
            expect(interior.resolveKey('author.userId')).toEqual({
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
                input: 'author.userId',
                segment: 'author',
            });

            // a nested interior never regains dotted access
            const nested = interior.descendElement('replies') as ResolutionScope<'filters'>;

            expect(nested.resolveKey('text').success).toBeTruthy();
            expect(nested.resolveKey('author.userId')).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
            });

            const throwing = ResolutionScope.for(local, Parameter.FILTERS, 'post', { throwOnFailure: true });
            const thrown = throwing.descendElement('comments') as ResolutionScope<'filters'>;

            expect(() => thrown.resolveKey('author.userId')).toThrow(FiltersParseError);
        });

        it('should refuse an array-operator target inside a declared but unregistered relation', () => {
            const local = buildRegistry({}, { relations: { allowed: ['postTags', 'comments'] } });
            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'post');
            const interior = scope.descendElement('comments') as ResolutionScope<'filters'>;

            expect(interior.resolveKey('author', 'author', { relationTarget: true })).toEqual({
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
                input: 'author',
                segment: 'author',
            });
            // a plain comparison on the same column stays a column
            expect(interior.resolveKey('author').success).toBeTruthy();

            const throwing = ResolutionScope.for(local, Parameter.FILTERS, 'post', { throwOnFailure: true });
            const thrown = throwing.descendElement('comments') as ResolutionScope<'filters'>;

            expect(() => thrown.resolveKey('author', 'author', { relationTarget: true })).toThrow(FiltersParseError);

            // an array column interior keeps accepting array-operator targets
            const declared = ResolutionScope.for(
                buildRegistry({ arrays: ['tags'] }, { relations: { allowed: ['postTags', 'comments'] } }),
                Parameter.FILTERS,
                'post',
            );
            const array = declared.descendElement('tags') as ResolutionScope<'filters'>;

            expect(array.resolveKey('sub', 'sub', { relationTarget: true }).success).toBeTruthy();
        });

        it('should refuse every key inside a declared but unregistered relation under strict mode', () => {
            const local = buildRegistry({}, { relations: { allowed: ['postTags', 'comments'] } });
            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'post', { strict: true });
            const interior = scope.descendElement('comments') as ResolutionScope<'filters'>;

            expect(interior.resolveKey('body')).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.KEY_NOT_PERMITTED,
            });
        });

        it('should treat a listed array column as an element scope even when a schema shares its name', () => {
            const obligationSink : PendingKeyValidation[] = [];
            const local = buildRegistry({ arrays: ['author'] });
            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'post', { obligationSink });

            expect(scope.checkArrayTarget('author')).toBeUndefined();
            expect(scope.resolveKey('author', 'author', { relationTarget: true }).success).toBeTruthy();
            expect(obligationSink).toEqual([]);

            const interior = scope.descendElement('author') as ResolutionScope<'filters'>;

            expect(interior.resolveKey('anything.deep')).toMatchObject({
                success: true,
                path: [],
                name: 'anything.deep',
            });
        });

        it('should keep registry descent by name on an unbound root scope', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS);
            const interior = scope.descendElement('author') as ResolutionScope<'filters'>;

            expect(interior.resolveKey('userId').success).toBeTruthy();
            expect(interior.resolveKey('nope')).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.KEY_NOT_PERMITTED,
            });
        });
    });

    describe('PR #1007 review', () => {
        it('should classify a standalone schema relation target by registry name, like its descent', () => {
            const local = buildRegistry();
            const scope = ResolutionScope.for(local, Parameter.FILTERS, defineFiltersSchema({
                allowed: ['postTags', 'id'],
                relations: ['postTags'],
                arrays: [],
            }));

            expect(scope.checkArrayTarget('postTags')).toBeUndefined();
            expect(scope.resolveKey('postTags', 'postTags', { relationTarget: true }).success).toBeTruthy();
            // a non-relation target is still refused by the empty list
            expect(scope.checkArrayTarget('id')).toEqual(KEY_NOT_PERMITTED('id'));

            // the relation target stays governed by `relations`
            const narrowed = ResolutionScope.for(local, Parameter.FILTERS, defineFiltersSchema({
                allowed: ['postTags'],
                relations: [],
                arrays: [],
            }));

            expect(narrowed.resolveKey('postTags', 'postTags', { relationTarget: true })).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.PATH_NOT_PERMITTED,
            });
        });

        it('should refuse a registered relation at the depth limit instead of opening an element scope', () => {
            const local = new SchemaRegistry();

            local.add(defineSchema({
                name: 'node',
                filters: { allowed: ['children', 'labels', 'name'], arrays: ['labels'] },
                relations: { allowed: ['children'] },
                schemaMapping: { children: 'node' },
            }));

            let scope = ResolutionScope.for(local, Parameter.FILTERS, 'node') as ResolutionScope<'filters'>;

            for (let i = 0; i < MAX_TRAVERSAL_DEPTH; i++) {
                scope = scope.descendElement('children') as ResolutionScope<'filters'>;

                expect(scope).toBeInstanceOf(ResolutionScope);
                // bound: an element scope would accept any key
                expect(scope.resolveKey('unknown').success).toBeFalsy();
            }

            expect(scope.descendElement('children')).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
            });

            // a target no schema describes still gets its element scope
            const element = scope.descendElement('labels') as ResolutionScope<'filters'>;

            expect(element).toBeInstanceOf(ResolutionScope);
            expect(element.resolveKey('a.b').success).toBeTruthy();
        });

        it('should refuse an empty dotted segment inside an array element scope', () => {
            const scope = ResolutionScope.for(buildRegistry({ arrays: ['tags'] }), Parameter.FILTERS, 'post');
            const interior = scope.descendElement('tags') as ResolutionScope<'filters'>;

            for (const key of ['a..b', 'a.', '.a', '.']) {
                expect(interior.resolveKey(key)).toMatchObject({
                    success: false,
                    code: KeyResolutionErrorCode.KEY_INVALID,
                });
            }

            expect(interior.resolveKey('a.b.c').success).toBeTruthy();
        });
    });

    describe('reserved names', () => {
        const RESERVED = ['__proto__', 'constructor', 'prototype', '__proto__.x', 'a.constructor', 'a.prototype.b'];

        it('should refuse a reserved segment inside an array element scope', () => {
            const scope = ResolutionScope.for(buildRegistry({ arrays: ['tags'] }), Parameter.FILTERS, 'post');
            const interior = scope.descendElement('tags') as ResolutionScope<'filters'>;

            for (const key of RESERVED) {
                expect(interior.resolveKey(key)).toMatchObject({
                    success: false,
                    code: KeyResolutionErrorCode.KEY_INVALID,
                });
            }

            expect(interior.resolveKey('proto.x').success).toBeTruthy();
        });

        it('should refuse a reserved name inside a relation element scope', () => {
            const local = buildRegistry({}, { relations: { allowed: ['postTags', 'comments'] } });
            const scope = ResolutionScope.for(local, Parameter.FILTERS, 'post');
            const interior = scope.descendElement('comments') as ResolutionScope<'filters'>;

            for (const key of ['__proto__', 'constructor', 'prototype']) {
                expect(interior.resolveKey(key)).toMatchObject({
                    success: false,
                    code: KeyResolutionErrorCode.KEY_INVALID,
                });
            }

            expect(interior.resolveKey('body').success).toBeTruthy();
        });
    });

    describe('chained alias', () => {
        // x aliases items, and items aliases realm: the canonical name a
        // resolution returns must not be mapped a second time (#1019).
        function buildChainedRegistry() : SchemaRegistry {
            const local = new SchemaRegistry();

            local.add(defineSchema({
                name: 'user',
                filters: {
                    allowed: ['id', 'items', 'realm'],
                    mapping: { x: 'items', items: 'realm' },
                },
                relations: { allowed: ['items', 'realm'] },
                schemaMapping: { items: 'item' },
            }));
            local.add(defineSchema({ name: 'item', filters: { allowed: ['id'] } }));
            local.add(defineSchema({ name: 'realm', filters: { allowed: ['id', 'secret'] } }));

            return local;
        }

        it('should descend the canonical target of an array operator without mapping it again', () => {
            const scope = ResolutionScope.for(buildChainedRegistry(), Parameter.FILTERS, 'user');
            const resolved = scope.resolveKey('x', 'x', { relationTarget: true });

            expect(resolved).toMatchObject({ success: true, name: 'items' });

            const interior = scope.descendElement('items') as ResolutionScope<'filters'>;

            expect(interior).toBeInstanceOf(ResolutionScope);
            expect(interior.path).toEqual(['items']);
            expect(interior.resolveKey('id').success).toBeTruthy();
            expect(interior.resolveKey('secret')).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.KEY_NOT_PERMITTED,
            });
        });
    });

    describe('definition', () => {
        const cases : [string, Record<string, any>][] = [
            ['relations.allowed', { relations: { allowed: ['comments'] } }],
            ['a relations.allowed path', { relations: { allowed: ['comments.author'] } }],
            ['relations.default', { relations: { default: ['comments'] } }],
            ['relations.keyValue', { relations: { keyValue: ['comments'] } }],
            ['filters.relations', { filters: { arrays: ['comments'], relations: ['comments'] } }],
            ['schemaMapping', { schemaMapping: { comments: 'comment' } }],
        ];

        it.each(cases)('should refuse an arrays entry that %s declares a relation', (_, input) => {
            const define = () => defineSchema({
                name: 'post',
                ...input,
                filters: { arrays: ['comments'], ...input.filters },
            });

            expect(define).toThrow(SchemaError);

            try {
                define();
            } catch (e) {
                expect((e as SchemaError).code).toBe(ErrorCode.KEY_INVALID);
                expect((e as SchemaError).message).toContain('comments');
            }
        });

        it('should refuse an arrays entry its standalone filters schema declares a relation', () => {
            expect(() => defineFiltersSchema({ arrays: ['comments'], relations: ['comments'] }))
                .toThrow(SchemaError);
        });

        it('should accept an arrays entry no relation declaration names', () => {
            expect(() => defineSchema({
                name: 'post',
                filters: { arrays: ['tags', 'comment'] },
                relations: { allowed: ['comments', 'tagsOwner.tags'] },
                schemaMapping: { owner: 'user' },
            })).not.toThrow();
        });
    });

    describe('describe', () => {
        it('should expose the arrays declaration', () => {
            expect(buildRegistry({ arrays: ['tags'] }).getOrFail('post').describe().filters?.arrays).toEqual(['tags']);
            expect(buildRegistry().getOrFail('post').describe().filters?.arrays).toBeNull();
        });
    });
});
