/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Field,
    FieldOperator,
    Fields,
    ITSELF,
    Query,
    Relation,
    Relations,
    SchemaRegistry,
    defineQuery,
    defineSchema,
    elemMatch,
    eq,
    inArray,
    or,
    preserve,
} from '@rapiq/core';
import {
    MemoryCacheDriver,
    TaggedCache,
    collectQueryTags,
    isCacheError,
    isCacheable,
    normalizeScopedUuid,
    rememberQuery,
} from '../../../src';
import type { ITaggedCache, ScopedTagValue } from '../../../src';
import { registry, userRoleSchema } from '../../data/schema';
import type { Realm, Role, UserRole } from '../../data/type';

/**
 * A graph for filters applied to a relation itself: `role` reaches `realm`
 * (to-one) and `permissions` (to-many), `realm` reaches its `owner`, and
 * `labels` is a scalar array column that maps onto no schema.
 */
function buildRelationRegistry() : SchemaRegistry {
    const output = new SchemaRegistry();

    output.add(defineSchema({
        name: 'role',
        filters: { allowed: ['id', 'realm', 'permissions', 'labels'] },
        relations: { allowed: ['realm', 'permissions'] },
        indexes: [['id']],
        schemaMapping: { permissions: 'permission' },
    }));
    output.add(defineSchema({
        name: 'realm',
        filters: { allowed: ['id', 'name', 'owner'] },
        relations: { allowed: ['owner'] },
        indexes: [['id']],
        schemaMapping: { owner: 'user' },
    }));
    output.add(defineSchema({
        name: 'permission',
        filters: { allowed: ['id', 'name'] },
        indexes: [['id']],
    }));
    output.add(defineSchema({
        name: 'user',
        filters: { allowed: ['id', 'name'] },
        indexes: [['id']],
    }));

    return output;
}

describe('src/query/module.ts', () => {
    describe('isCacheable', () => {
        it('should accept a query without field conditions', () => {
            expect(isCacheable(defineQuery<Role>({ fields: ['id', 'name'], relations: ['realm'] }))).toBeTruthy();
        });

        it('should refuse a query whose root field carries a condition', () => {
            const query = new Query({
                fields: new Fields([
                    new Field('id'),
                    new Field('secret', undefined, eq('ownerId', 'u1')),
                ]),
            });

            expect(isCacheable(query)).toBeFalsy();
        });

        it('should refuse a query whose relation field carries a condition', () => {
            const query = new Query({
                fields: new Fields([
                    new Field('realm.name', undefined, eq('realm.ownerId', 'u1')),
                ]),
            });

            expect(isCacheable(query)).toBeFalsy();
        });

        it('should refuse a query whose whole-prefix read carries a name suffix condition', () => {
            const query = new Query({ fields: new Fields([new Field('attributes', undefined, undefined, eq(ITSELF, 'department'))]) });

            expect(isCacheable(query)).toBeFalsy();
        });

        it('should refuse a query whose relation carries a key gate', () => {
            const query = new Query({
                relations: new Relations([
                    new Relation('realm'),
                    new Relation('attributes', (keys) => keys),
                ]),
            });

            expect(isCacheable(query)).toBeFalsy();
        });

        it('should accept a gated key-value relation whose keys the fieldset names', () => {
            // only the named keys load, judged at parse time: the gate never runs.
            const query = new Query({
                relations: new Relations([new Relation('attributes', (keys) => keys)]),
                fields: new Fields([new Field('id'), new Field('attributes.department')]),
            });

            expect(isCacheable(query)).toBeTruthy();
        });

        it('should refuse a gated key-value relation with an exclusion-only fieldset', () => {
            // a whole-map read minus the exclusions: the gate decides per request.
            const query = new Query({
                relations: new Relations([new Relation('attributes', (keys) => keys)]),
                fields: new Fields([new Field('attributes.salary', FieldOperator.EXCLUDE)]),
            });

            expect(isCacheable(query)).toBeFalsy();
        });

        it('should accept a key-value relation without a key gate', () => {
            const query = new Query({ relations: new Relations([new Relation('attributes')]) });

            expect(isCacheable(query)).toBeTruthy();
        });
    });

    describe('collectQueryTags', () => {
        it('should emit the collection and record tags of the root and of an included relation', () => {
            const tags = collectQueryTags({
                query: defineQuery<Role>({ relations: ['realm'] }),
                schema: 'role',
                registry,
                value: [
                    {
                        id: 'r1',
                        name: 'admin',
                        realmId: 'x',
                        realm: { id: 'x', name: 'master' },
                    },
                    {
                        id: 'r2',
                        name: 'user',
                        realmId: 'x',
                        realm: { id: 'x', name: 'master' },
                    },
                ],
            });

            expect(tags).toEqual(['role', 'realm', 'role:r1', 'role:r2', 'realm:x']);
        });

        it('should skip a key-value relation: no collection tag, no throw', () => {
            const keyValueRegistry = new SchemaRegistry();

            keyValueRegistry.add(defineSchema({
                name: 'user',
                fields: { allowed: ['id'] },
                filters: { allowed: ['id', 'attributes.department'] },
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            }));

            const tags = collectQueryTags({
                query: defineQuery<any>({
                    relations: ['attributes'],
                    fields: ['id', 'attributes.app.theme'],
                    filters: eq('attributes.department', 'sales'),
                }),
                schema: 'user',
                registry: keyValueRegistry,
                value: [{ id: 'u1', attributes: { department: 'sales' } }],
            });

            expect(tags).toEqual(['user', 'user:u1']);
        });

        it('should keep every ordinary relation tag next to a key-value relation', () => {
            const keyValueRegistry = new SchemaRegistry();

            keyValueRegistry.add(defineSchema({
                name: 'user',
                fields: { allowed: ['id'] },
                filters: { allowed: ['id', 'realm.name', 'attributes.department'] },
                relations: { allowed: ['realm', 'attributes'], keyValue: ['attributes'] },
            }));
            keyValueRegistry.add(defineSchema({
                name: 'realm',
                fields: { allowed: ['id', 'name'] },
                filters: { allowed: ['id', 'name'] },
            }));

            const tags = collectQueryTags({
                query: defineQuery<any>({
                    relations: ['attributes', 'realm'],
                    fields: ['id', 'attributes.app.theme', 'realm.name'],
                    filters: eq('realm.name', 'master'),
                }),
                schema: 'user',
                registry: keyValueRegistry,
                value: [{
                    id: 'u1', 
                    realm: { id: 'r1', name: 'master' }, 
                    attributes: { department: 'sales' }, 
                }],
            });

            expect(tags).toEqual(['user', 'realm', 'user:u1', 'realm:r1']);
        });

        it('should accept a schema instance as well as a name', () => {
            const tags = collectQueryTags({
                query: defineQuery<Role>({}),
                schema: registry.getOrFail('role'),
                registry,
                value: { id: 'r1' },
            });

            expect(tags).toEqual(['role', 'role:r1']);
        });

        it('should still emit the collection tags for an empty result', () => {
            const tags = collectQueryTags({
                query: defineQuery<Role>({ relations: ['realm'] }),
                schema: 'role',
                registry,
                value: [],
            });

            expect(tags).toEqual(['role', 'realm']);
        });

        it('should emit nothing but the collection tag for a null result', () => {
            expect(collectQueryTags({
                query: defineQuery<Role>({}),
                schema: 'role',
                registry,
                value: null,
            })).toEqual(['role']);
        });

        it('should replace the collection tag with a scoped tag for an eq on an index-leading column', () => {
            const tags = collectQueryTags({
                query: defineQuery<UserRole>({ filters: { userId: 'u1' } }),
                schema: 'userRole',
                registry,
                caseSensitive: ['userId'],
                value: [{
                    id: 'ur1',
                    userId: 'u1',
                    roleId: 'r1',
                }],
            });

            expect(tags).toEqual(['userRole:userId=u1', 'userRole:ur1']);
        });

        it('should emit one scoped tag per value of an in condition', () => {
            const tags = collectQueryTags({
                query: defineQuery<UserRole>({ filters: inArray('userId', ['u1', 'u2']) }),
                schema: 'userRole',
                registry,
                caseSensitive: ['userId'],
                value: [],
            });

            expect(tags).toEqual(['userRole:userId=u1', 'userRole:userId=u2']);
        });

        it('should scope on every index-leading conjunct of a root AND', () => {
            const tags = collectQueryTags({
                query: defineQuery<UserRole>({ filters: { userId: 'u1', roleId: 'r1' } }),
                schema: 'userRole',
                registry,
                caseSensitive: true,
                value: [],
            });

            expect(tags).toEqual(['userRole:userId=u1', 'userRole:roleId=r1']);
        });

        it('should not scope on a date string, which the writer never spells alike', () => {
            // the writer's row holds a `Date` (no scoped tag) or the
            // database's storage form, never the ISO string the wire carried.
            expect(collectQueryTags({
                query: defineQuery<UserRole>({ filters: { userId: '2026-01-02T03:04:05.000Z' } }),
                schema: 'userRole',
                registry,
                caseSensitive: true,
                value: [],
            })).toEqual(['userRole']);

            expect(collectQueryTags({
                query: defineQuery<UserRole>({ filters: inArray('userId', ['u1', '2026-01-02']) }),
                schema: 'userRole',
                registry,
                caseSensitive: true,
                value: [],
            })).toEqual(['userRole']);
        });

        it('should not scope a string on a column compared case-insensitively', () => {
            // `realm.name` leads an index but the query is not executed
            // case-sensitively on it: `Master` matches a row holding
            // `master`, whose write bumps `realm:name=master`.
            expect(collectQueryTags({
                query: defineQuery<Realm>({ filters: { name: 'Master' } }),
                schema: 'realm',
                registry,
                caseSensitive: ['id'],
                value: [],
            })).toEqual(['realm']);

            expect(collectQueryTags({
                query: defineQuery<Realm>({ filters: { id: 'r1' } }),
                schema: 'realm',
                registry,
                caseSensitive: ['id'],
                value: [],
            })).toEqual(['realm:id=r1']);

            expect(collectQueryTags({
                query: defineQuery<Realm>({ filters: { name: 'master' } }),
                schema: 'realm',
                registry,
                caseSensitive: true,
                value: [],
            })).toEqual(['realm:name=master']);
        });

        it('should read case sensitivity from the execute option, never from the schema', () => {
            // `userId` is listed under the schema's `filters.caseSensitive`,
            // but an adapter executed without the option folds the
            // comparison: `U1` matches a row holding `u1`.
            expect(userRoleSchema.filters.caseSensitive).toContain('userId');

            for (const caseSensitive of [undefined, false, [] as string[], ['roleId']]) {
                expect(collectQueryTags({
                    query: defineQuery<UserRole>({ filters: { userId: 'U1' } }),
                    schema: 'userRole',
                    registry,
                    caseSensitive,
                    value: [],
                })).toEqual(['userRole']);
            }

            // a number never folds, so it scopes whatever the option says.
            expect(collectQueryTags({
                query: defineQuery({ filters: eq('userId', 7) }),
                schema: 'userRole',
                registry,
                value: [],
            })).toEqual(['userRole:userId=7']);
        });

        it('should spell a boolean and a number, and a Date and its epoch, alike', () => {
            const date = new Date('2026-01-02T03:04:05.000Z');

            const tagsOf = (value: unknown) => collectQueryTags({
                query: defineQuery({ filters: eq('realmId', value) }),
                schema: 'role',
                registry,
                value: [],
            });

            expect(tagsOf(true)).toEqual(tagsOf(1));
            expect(tagsOf(false)).toEqual(tagsOf(0));
            expect(tagsOf(date)).toEqual(tagsOf(date.getTime()));
            expect(tagsOf(date)).toEqual([`role:realmId=${date.getTime()}`]);

            // an invalid Date has no spelling, and a date string never
            // scopes, even on a case-sensitive column.
            expect(tagsOf(new Date(NaN))).toEqual(['role']);
            expect(collectQueryTags({
                query: defineQuery({ filters: eq('realmId', date.toISOString()) }),
                schema: 'role',
                registry,
                caseSensitive: true,
                value: [],
            })).toEqual(['role']);
        });

        it('should fall back to the collection tag for a filter on a column leading no index', () => {
            const tags = collectQueryTags({
                query: defineQuery<Role>({ filters: { name: 'admin' } }),
                schema: 'role',
                registry,
                value: [],
            });

            expect(tags).toEqual(['role']);
        });

        it('should spell a null scope as null', () => {
            const tags = collectQueryTags({
                query: defineQuery<Role>({ filters: eq('realmId', null) }),
                schema: 'role',
                registry,
                value: [],
            });

            expect(tags).toEqual(['role:realmId=null']);
        });

        it('should not scope on a non-scalar value', () => {
            const tags = collectQueryTags({
                query: defineQuery<Role>({ filters: inArray('realmId', ['x', { nested: true } as never]) }),
                schema: 'role',
                registry,
                caseSensitive: true,
                value: [],
            });

            expect(tags).toEqual(['role']);
        });

        it('should add the relation collection tag for a dotted filter', () => {
            const tags = collectQueryTags({
                query: defineQuery<Role>({ filters: { 'realm.name': 'master' } }),
                schema: 'role',
                registry,
                value: [],
            });

            expect(tags).toEqual(['role', 'realm']);
        });

        it('should add the relation collection tag for a dotted sort key and a dotted field', () => {
            expect(collectQueryTags({
                query: defineQuery<Role>({ sorts: ['realm.name'] }),
                schema: 'role',
                registry,
                value: [],
            })).toEqual(['role', 'realm']);

            expect(collectQueryTags({
                query: defineQuery<Role>({ fields: ['id', 'realm.name'] }),
                schema: 'role',
                registry,
                value: [],
            })).toEqual(['role', 'realm']);
        });

        it('should refuse an elemMatch on a declared relation whose schema is not registered', () => {
            // `user` is in userRole's relations.allowed, but no `user` schema exists.
            let error : unknown;

            try {
                collectQueryTags({
                    query: defineQuery({ filters: elemMatch('user', eq('name', 'x')) }),
                    schema: 'userRole',
                    registry,
                    value: [],
                });
            } catch (e) {
                error = e;
            }

            expect(isCacheError(error)).toBe(true);
        });

        it('should refuse an elemMatch on a relation declared by filters.relations or schemaMapping alone', () => {
            const local = new SchemaRegistry();

            local.add(defineSchema({
                name: 'post',
                relations: { allowed: [] },
                filters: { relations: ['comments'] },
                schemaMapping: { author: 'writer' },
            }));

            for (const name of ['comments', 'author']) {
                let error : unknown;

                try {
                    collectQueryTags({
                        query: defineQuery({ filters: elemMatch(name, eq('body', 'x')) }),
                        schema: 'post',
                        registry: local,
                        value: [],
                    });
                } catch (e) {
                    error = e;
                }

                expect(isCacheError(error)).toBe(true);
            }
        });

        it('should add the relation collection tag for an elemMatch on a to-one relation', () => {
            const relationRegistry = buildRelationRegistry();

            expect(collectQueryTags({
                query: defineQuery({ filters: elemMatch('realm', eq('name', 'master')) }),
                schema: 'role',
                registry: relationRegistry,
                value: [{ id: 'r1' }],
            })).toEqual(['role', 'realm', 'role:r1']);
        });

        it('should add the relation collection tag for an elemMatch on a to-many relation', () => {
            expect(collectQueryTags({
                query: defineQuery({ filters: elemMatch('permissions', eq('name', 'x')) }),
                schema: 'role',
                registry: buildRelationRegistry(),
                value: [],
            })).toEqual(['role', 'permission']);
        });

        it('should resolve the keys of an elemMatch interior against the relation', () => {
            const relationRegistry = buildRelationRegistry();

            // a dotted interior key walks on from the relation.
            expect(collectQueryTags({
                query: defineQuery({ filters: elemMatch('realm', eq('owner.name', 'admin')) }),
                schema: 'role',
                registry: relationRegistry,
                value: [],
            })).toEqual(['role', 'realm', 'user']);

            // so does a nested elemMatch, and an ITSELF leaf adds nothing.
            expect(collectQueryTags({
                query: defineQuery({ filters: elemMatch('realm', elemMatch('owner', eq(ITSELF, 'u1'))) }),
                schema: 'role',
                registry: relationRegistry,
                value: [],
            })).toEqual(['role', 'realm', 'user']);
        });

        it('should treat a filters.arrays column as no relation, even when a schema shares its name (#1005)', () => {
            const local = new SchemaRegistry();

            local.add(defineSchema({
                name: 'post',
                filters: { allowed: ['id', 'author', 'labels'], arrays: ['author', 'labels'] },
                relations: { allowed: [] },
            }));
            local.add(defineSchema({ name: 'author', filters: { allowed: ['userId'] } }));

            // the interior is an element scope: its dotted keys are element
            // sub-paths and join nothing.
            for (const filters of [
                elemMatch('author', eq('anything.deep', 'x')),
                elemMatch('labels', eq('author.userId', 'x')),
            ]) {
                expect(collectQueryTags({
                    query: defineQuery({ filters }),
                    schema: 'post',
                    registry: local,
                    value: [],
                })).toEqual(['post']);
            }
        });

        it('should add no relation tag and not throw for an elemMatch on a scalar or JSON array', () => {
            const relationRegistry = buildRelationRegistry();

            expect(collectQueryTags({
                query: defineQuery({ filters: elemMatch('labels', eq(ITSELF, 'a')) }),
                schema: 'role',
                registry: relationRegistry,
                value: [],
            })).toEqual(['role']);

            // an array of objects: the interior key is a property, no join.
            expect(collectQueryTags({
                query: defineQuery({ filters: elemMatch('labels', eq('code', 'a')) }),
                schema: 'role',
                registry: relationRegistry,
                value: [],
            })).toEqual(['role']);
        });

        it('should not scope on an OR root', () => {
            const tags = collectQueryTags({
                query: defineQuery<UserRole>({ filters: or(eq('userId', 'u1'), eq('userId', 'u2')) }),
                schema: 'userRole',
                registry,
                caseSensitive: true,
                value: [],
            });

            expect(tags).toEqual(['userRole']);
        });

        it('should treat a preserved root AND as one non-scoping conjunct', () => {
            const tags = collectQueryTags({
                query: new Query({ filters: preserve(defineQuery<UserRole>({ filters: { userId: 'u1' } }).filters) }),
                schema: 'userRole',
                registry,
                caseSensitive: true,
                value: [],
            });

            expect(tags).toEqual(['userRole']);
        });

        it('should not scope on a dotted eq but still add its relation tag', () => {
            const tags = collectQueryTags({
                query: defineQuery<Role>({ filters: { 'realm.id': 'x' } }),
                schema: 'role',
                registry,
                caseSensitive: true,
                value: [],
            });

            expect(tags).toEqual(['role', 'realm']);
        });

        it('should follow a relation that holds an array of rows', () => {
            const tags = collectQueryTags({
                query: defineQuery<UserRole>({ relations: ['role'] }),
                schema: 'userRole',
                registry,
                value: {
                    id: 'ur1',
                    userId: 'u1',
                    roleId: 'r1',
                    role: [{ id: 'r1' }, { id: 'r2' }],
                },
            });

            expect(tags).toEqual(['userRole', 'role', 'userRole:ur1', 'role:r1', 'role:r2']);
        });

        it('should follow a nested relation path and tag every level', () => {
            const tags = collectQueryTags({
                query: defineQuery<UserRole>({ relations: ['role.realm'] }),
                schema: 'userRole',
                registry,
                value: { id: 'ur1', role: { id: 'r1', realm: { id: 'x' } } },
            });

            expect(tags).toEqual(['userRole', 'role', 'realm', 'userRole:ur1', 'role:r1', 'realm:x']);
        });

        it('should take the record tags from the rows the extractor returns', () => {
            // a findAndCount tuple
            expect(collectQueryTags({
                query: defineQuery<Role>({ relations: ['realm'] }),
                schema: 'role',
                registry,
                value: [[{ id: 'r1', realm: { id: 'x' } }], 1] as [Record<string, any>[], number],
                rows: ([rows]) => rows,
            })).toEqual(['role', 'realm', 'role:r1', 'realm:x']);

            // an envelope
            expect(collectQueryTags({
                query: defineQuery<Role>({}),
                schema: 'role',
                registry,
                value: { data: [{ id: 'r1' }, { id: 'r2' }], meta: { total: 2 } },
                rows: (value) => value.data,
            })).toEqual(['role', 'role:r1', 'role:r2']);
        });

        it('should skip a row without the key property and honour a custom key', () => {
            expect(collectQueryTags({
                query: defineQuery<Role>({}),
                schema: 'role',
                registry,
                value: [{ name: 'no id' }],
            })).toEqual(['role']);

            expect(collectQueryTags({
                query: defineQuery<Role>({}),
                schema: 'role',
                registry,
                value: [{ name: 'admin' }],
                primaryKey: 'name',
            })).toEqual(['role', 'role:admin']);
        });

        it('should throw a CacheError for a relation the registry cannot resolve', () => {
            let error : unknown;

            try {
                collectQueryTags({
                    query: defineQuery<UserRole>({ relations: ['user'] }),
                    schema: 'userRole',
                    registry,
                    value: [],
                });
            } catch (e) {
                error = e;
            }

            expect(isCacheError(error)).toBeTruthy();
            expect((error as Error).message).toMatch(/user/);
        });

        it('should throw a CacheError for a root schema the registry lacks', () => {
            expect(() => collectQueryTags({
                query: defineQuery({}),
                schema: 'unknown',
                registry,
                value: [],
            })).toThrow(/unknown/);
        });
    });

    describe('rememberQuery', () => {
        it('should cache a cacheable query under the derived tags', async () => {
            const cache = new TaggedCache({ driver: new MemoryCacheDriver() });
            let reads = 0;
            const rows = [{
                id: 'r1',
                name: 'admin',
                realmId: 'x',
                realm: { id: 'x', name: 'master' },
            }];
            const read = async () => {
                reads++;

                return rows;
            };
            const input = {
                key: 'roles?include=realm',
                query: defineQuery<Role>({ relations: ['realm'] }),
                schema: 'role',
                registry,
            };

            expect(await rememberQuery(cache, input, read)).toEqual(rows);
            expect(await rememberQuery(cache, input, read)).toEqual(rows);
            expect(reads).toEqual(1);

            await cache.invalidate(['realm:x']);

            expect(await rememberQuery(cache, input, read)).toEqual(rows);
            expect(reads).toEqual(2);
        });

        it('should accept anything that can remember', async () => {
            // a double typed against `remember` alone: rememberQuery needs
            // nothing else of the cache.
            const calls : string[][] = [];
            const cache : Pick<ITaggedCache, 'remember'> = {
                async remember(key, read, options) {
                    const value = await read();

                    calls.push([key, ...options.tags(value)]);

                    return value;
                },
            };

            const rows = [{ id: 'r1', name: 'admin' }];

            expect(await rememberQuery(cache, {
                key: 'roles',
                query: defineQuery<Role>({}),
                schema: 'role',
                registry,
            }, async () => rows)).toEqual(rows);
            expect(calls).toEqual([['roles', 'role', 'role:r1']]);
        });

        it('should bypass the cache for a query that is not cacheable', async () => {
            const cache = new TaggedCache({ driver: new MemoryCacheDriver() });
            let reads = 0;
            const read = async () => {
                reads++;

                return [];
            };
            const input = {
                key: 'roles',
                query: new Query({ fields: new Fields([new Field('secret', undefined, eq('ownerId', 'u1'))]) }),
                schema: 'role',
                registry,
            };

            await rememberQuery(cache, input, read);
            await rememberQuery(cache, input, read);
            expect(reads).toEqual(2);
        });

        it('should bypass the cache for a key-value relation carrying a key gate only', async () => {
            const keyValueRegistry = new SchemaRegistry();

            keyValueRegistry.add(defineSchema({
                name: 'user',
                fields: { allowed: ['id'] },
                relations: { allowed: ['realm', 'attributes'], keyValue: ['attributes'] },
            }));
            keyValueRegistry.add(defineSchema({ name: 'realm' }));

            const cache = new TaggedCache({ driver: new MemoryCacheDriver() });
            let reads = 0;
            const read = async () => {
                reads++;

                return [];
            };

            const gated = {
                key: 'users-gated',
                query: new Query({ relations: new Relations([new Relation('attributes', (keys) => keys)]) }),
                schema: 'user',
                registry: keyValueRegistry,
            };

            await rememberQuery(cache, gated, read);
            await rememberQuery(cache, gated, read);
            expect(reads).toEqual(2);

            reads = 0;

            const ungated = {
                key: 'users-keyed',
                query: defineQuery<any>({ relations: ['realm', 'attributes'] }),
                schema: 'user',
                registry: keyValueRegistry,
            };

            await rememberQuery(cache, ungated, read);
            await rememberQuery(cache, ungated, read);
            expect(reads).toEqual(1);
        });

        it('should invalidate an elemMatch read through the relation collection tag', async () => {
            const cache = new TaggedCache({ driver: new MemoryCacheDriver() });
            let reads = 0;
            const input = {
                key: 'role?filter=elemMatch(realm,eq(name,master))',
                query: defineQuery({ filters: elemMatch('realm', eq('name', 'master')) }),
                schema: 'role',
                registry: buildRelationRegistry(),
            };
            const read = async () => {
                reads++;

                return [{ id: 'r1' }];
            };

            await rememberQuery(cache, input, read);
            await rememberQuery(cache, input, read);
            expect(reads).toEqual(1);

            // a realm rename bumps `realm`, which the read depends on.
            await cache.invalidate(['realm']);

            await rememberQuery(cache, input, read);
            expect(reads).toEqual(2);
        });

        it('should forward the rows extractor and the case sensitivity', async () => {
            const driver = new MemoryCacheDriver();
            const cache = new TaggedCache({ driver });

            await rememberQuery(cache, {
                key: 'userRole?filter[userId]=u1',
                query: defineQuery<UserRole>({ filters: { userId: 'u1' } }),
                schema: 'userRole',
                registry,
                caseSensitive: ['userId'],
                rows: ([rows]) => rows,
            }, async () => [[{ id: 'ur1', userId: 'u1' }], 1] as [Record<string, any>[], number]);

            const hit = await driver.read('userRole?filter[userId]=u1');

            expect(hit?.tags).toEqual(['userRole:userId=u1', 'userRole:ur1']);
        });

        it('should honour a custom primary key', async () => {
            const driver = new MemoryCacheDriver();
            const cache = new TaggedCache({ driver });

            await rememberQuery(cache, {
                key: 'roles',
                query: defineQuery<Role>({}),
                schema: 'role',
                registry,
                primaryKey: 'name',
            }, async () => [{ name: 'admin' }]);

            const hit = await driver.read('roles');

            expect(hit?.tags).toEqual(['role', 'role:admin']);
        });

        it('should union extra tags onto the derived ones, deduplicated', async () => {
            const driver = new MemoryCacheDriver();
            const cache = new TaggedCache({ driver });
            const seen : unknown[] = [];
            const rows = [{ id: 'r1' }];

            await rememberQuery(cache, {
                key: 'roles',
                query: defineQuery<Role>({}),
                schema: 'role',
                registry,
                tags: (value) => {
                    seen.push(value);

                    return ['role', 'policy:p1', 'policy:p1'];
                },
            }, async () => rows);

            expect(seen).toEqual([rows]);

            const hit = await driver.read('roles');

            expect(hit?.tags).toEqual(['role', 'role:r1', 'policy:p1']);
        });

        it('should invalidate a read through an extra tag', async () => {
            const cache = new TaggedCache({ driver: new MemoryCacheDriver() });
            let reads = 0;
            const input = {
                key: 'roles',
                query: defineQuery<Role>({}),
                schema: 'role',
                registry,
                tags: () => ['policy:p1'],
            };
            const read = async () => {
                reads++;

                return [{ id: 'r1' }];
            };

            await rememberQuery(cache, input, read);
            await rememberQuery(cache, input, read);
            expect(reads).toEqual(1);

            await cache.invalidate(['policy:p1']);

            await rememberQuery(cache, input, read);
            expect(reads).toEqual(2);
        });

        it('should not call the extra tags for a query that is not cacheable', async () => {
            const cache = new TaggedCache({ driver: new MemoryCacheDriver() });
            let calls = 0;

            await rememberQuery(cache, {
                key: 'roles',
                query: new Query({ fields: new Fields([new Field('secret', undefined, eq('ownerId', 'u1'))]) }),
                schema: 'role',
                registry,
                tags: () => {
                    calls++;

                    return [];
                },
            }, async () => []);

            expect(calls).toEqual(0);
        });

        it('should report a throwing extra tags function and answer the value unstored', async () => {
            const driver = new MemoryCacheDriver();
            const errors : unknown[] = [];
            const cache = new TaggedCache({
                driver,
                onError: (e) => {
                    errors.push(e);
                },
            });
            const failure = new Error('no tags');
            const rows = [{ id: 'r1' }];

            const value = await rememberQuery(cache, {
                key: 'roles',
                query: defineQuery<Role>({}),
                schema: 'role',
                registry,
                tags: () => {
                    throw failure;
                },
            }, async () => rows);

            expect(value).toEqual(rows);
            expect(errors).toEqual([failure]);
            expect(await driver.read('roles')).toBeNull();
        });

        it('should forward a per-call ttl', async () => {
            vi.useFakeTimers();

            try {
                const driver = new MemoryCacheDriver();
                const cache = new TaggedCache({ driver });
                const input = {
                    query: defineQuery<Role>({}),
                    schema: 'role',
                    registry,
                };

                await rememberQuery(cache, {
                    ...input,
                    key: 'short',
                    ttl: 1_000,
                }, async () => []);
                await rememberQuery(cache, { ...input, key: 'default' }, async () => []);

                vi.advanceTimersByTime(1_000);
                expect(await driver.read('short')).toBeNull();
                expect(await driver.read('default')).not.toBeNull();
            } finally {
                vi.useRealTimers();
            }
        });

        it.each([NaN, 0, -1])('should refuse a per-call ttl of %s before reading', async (ttl) => {
            const cache = new TaggedCache({ driver: new MemoryCacheDriver() });
            let reads = 0;
            let error : unknown;

            try {
                await rememberQuery(cache, {
                    key: 'roles',
                    query: defineQuery<Role>({}),
                    schema: 'role',
                    registry,
                    ttl,
                }, async () => {
                    reads++;

                    return [];
                });
            } catch (e) {
                error = e;
            }

            expect(isCacheError(error)).toBeTruthy();
            expect(reads).toEqual(0);
        });
    });
});

describe('src/query/module.ts (normalizeScopedValue)', () => {
    const UPPER = 'ABCDEF01-2345-6789-ABCD-EF0123456789';
    const LOWER = 'abcdef01-2345-6789-abcd-ef0123456789';

    it('should spell an eq value through the normalizer', () => {
        expect(collectQueryTags({
            query: defineQuery<UserRole>({ filters: { userId: UPPER } }),
            schema: 'userRole',
            registry,
            caseSensitive: ['userId'],
            normalizeScopedValue: normalizeScopedUuid,
            value: [],
        })).toEqual([`userRole:userId=${LOWER}`]);
    });

    it('should spell every in value through the normalizer', () => {
        expect(collectQueryTags({
            query: defineQuery<UserRole>({ filters: inArray('userId', [UPPER, 'u1']) }),
            schema: 'userRole',
            registry,
            caseSensitive: ['userId'],
            normalizeScopedValue: normalizeScopedUuid,
            value: [],
        })).toEqual([`userRole:userId=${LOWER}`, 'userRole:userId=u1']);
    });

    it('should keep the spelling without the option', () => {
        expect(collectQueryTags({
            query: defineQuery<UserRole>({ filters: { userId: UPPER } }),
            schema: 'userRole',
            registry,
            caseSensitive: ['userId'],
            value: [],
        })).toEqual([`userRole:userId=${UPPER}`]);
    });

    it('should hand the normalizer the schema name, the column and the value', () => {
        const calls : [string, string, ScopedTagValue][] = [];

        const tags = collectQueryTags({
            query: defineQuery<UserRole>({ filters: { userId: 'u1', roleId: 'r1' } }),
            schema: 'userRole',
            registry,
            caseSensitive: true,
            normalizeScopedValue: (schema, column, value) => {
                calls.push([schema, column, value]);

                return `${value}!`;
            },
            value: [],
        });

        expect(calls).toEqual([
            ['userRole', 'userId', 'u1'],
            ['userRole', 'roleId', 'r1'],
        ]);
        expect(tags).toEqual(['userRole:userId=u1!', 'userRole:roleId=r1!']);
    });

    it('should not make a string scope on a column compared case-insensitively', () => {
        let calls = 0;

        expect(collectQueryTags({
            query: defineQuery<UserRole>({ filters: { userId: UPPER } }),
            schema: 'userRole',
            registry,
            normalizeScopedValue: (_schema, _column, value) => {
                calls++;

                return normalizeScopedUuid(_schema, _column, value);
            },
            value: [],
        })).toEqual(['userRole']);
        expect(calls).toEqual(0);
    });

    it('should propagate a throwing normalizer', () => {
        expect(() => collectQueryTags({
            query: defineQuery<UserRole>({ filters: { userId: 'u1' } }),
            schema: 'userRole',
            registry,
            caseSensitive: true,
            normalizeScopedValue: () => {
                throw new Error('boom');
            },
            value: [],
        })).toThrow('boom');
    });

    it('should refuse a normalizer answering no scoped tag value', () => {
        let error : unknown;

        try {
            collectQueryTags({
                query: defineQuery<UserRole>({ filters: { userId: 'u1' } }),
                schema: 'userRole',
                registry,
                caseSensitive: true,
                normalizeScopedValue: () => ({}) as ScopedTagValue,
                value: [],
            });
        } catch (e) {
            error = e;
        }

        expect(isCacheError(error)).toBe(true);
    });

    it('should forward the normalizer through rememberQuery', async () => {
        const driver = new MemoryCacheDriver();
        const cache = new TaggedCache({ driver });

        await rememberQuery(cache, {
            key: 'userRole',
            query: defineQuery<UserRole>({ filters: { userId: UPPER } }),
            schema: 'userRole',
            registry,
            caseSensitive: ['userId'],
            normalizeScopedValue: normalizeScopedUuid,
        }, async () => []);

        expect((await driver.read('userRole'))?.tags).toEqual([`userRole:userId=${LOWER}`]);
    });
});
