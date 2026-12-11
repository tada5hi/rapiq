/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { expectTypeOf } from 'vitest';
import { collectConditionFields, defineQuery, defineSchema } from '../../src';
import type {
    ArrayKeys,
    FieldKeys,
    MapEntryKeys,
    MapKeys,
    NestedKeys,
    NestedResourceKeys,
    ParameterSchema,
    SimpleKeys,
    SimpleResourceKeys,
    SortsSchema,
    TypeFromNestedKeyPath,
    WildcardKeys,
} from '../../src';
import type {
    BagUserPermission, 
    Event, 
    User,
} from '../data/type';

describe('src/types.ts', () => {
    describe('bigint columns', () => {
        // a prisma BigInt field and a drizzle bigint-mode column are bigint
        type Ledger = {
            id: bigint,
            seq: bigint | null,
            name: string,
        };

        it('should admit a bigint property as a simple key', () => {
            expectTypeOf<'id' | 'seq'>().toMatchTypeOf<SimpleKeys<Ledger>>();
        });

        it('should let a schema type, allow and filter a bigint property', () => {
            const schema = defineSchema<Ledger>({
                types: { id: 'bigint', seq: 'bigint' },
                filters: { allowed: ['id', 'seq'] },
                sorts: { allowed: ['seq'] },
            });

            expect(schema.types).toEqual({ id: { type: 'bigint' }, seq: { type: 'bigint' } });

            const query = defineQuery<Ledger>({ filters: { id: 9007199254740993n, seq: { $gt: 1n } } });

            expect(query.filters.value).toHaveLength(2);
        });
    });

    describe('ArrayKeys', () => {
        type Doc = {
            id: string,
            title: string | null,
            tags: string[],
            dates?: Date[],
            labels: Record<string, any>[] | null,
            matrix: number[][],
            comments: { id: string, body: string }[],
            author: { id: string, name: string } | null,
        };

        it('should admit arrays of scalars, index-signature bags and arrays', () => {
            const keys: ArrayKeys<Doc>[] = ['tags', 'dates', 'labels', 'matrix'];

            // @ts-expect-error a scalar column is no array
            const invalid: ArrayKeys<Doc>[] = ['title'];

            expect(keys).toBeDefined();
            expect(invalid).toBeDefined();
        });

        it('should exclude to-many and to-one relations', () => {
            // @ts-expect-error an array of records is a to-many relation
            const toMany: ArrayKeys<Doc>[] = ['comments'];

            // @ts-expect-error a record is a to-one relation
            const toOne: ArrayKeys<Doc>[] = ['author'];

            expect(toMany).toBeDefined();
            expect(toOne).toBeDefined();
        });

        it('should type the filters arrays option', () => {
            const schema = defineSchema<Doc>({ filters: { arrays: ['labels', 'tags'] } });

            // @ts-expect-error a scalar column is no array column
            defineSchema<Doc>({ filters: { arrays: ['id'] } });

            // @ts-expect-error a to-many relation is no array column
            defineSchema<Doc>({ filters: { arrays: ['comments'] } });

            expect(schema.filters.arrays).toEqual(['labels', 'tags']);
        });
    });

    describe('SimpleKeys', () => {
        it('should keep existing non-nullable behavior', () => {
            const keys: SimpleKeys<User>[] = ['id', 'name', 'email', 'age'];

            // @ts-expect-error a relation is not a simple key
            const invalid: SimpleKeys<User>[] = ['realm'];

            expect(keys).toBeDefined();
            expect(invalid).toBeDefined();
        });

        it('should treat JSON columns as leaf keys', () => {
            const keys: SimpleKeys<Event>[] = ['id', 'data', 'meta', 'created_at'];

            // @ts-expect-error a (nullable) relation is not a simple key
            const invalid: SimpleKeys<Event>[] = ['realm'];

            expect(keys).toBeDefined();
            expect(invalid).toBeDefined();
        });
    });

    describe('SimpleResourceKeys', () => {
        it('should cover nullable & optional relations', () => {
            const keys: SimpleResourceKeys<Event>[] = ['realm', 'user', 'items'];

            // @ts-expect-error a JSON column is not a resource key
            const invalid: SimpleResourceKeys<Event>[] = ['data'];

            expect(keys).toBeDefined();
            expect(invalid).toBeDefined();
        });

        it('should keep existing non-nullable behavior', () => {
            const keys: SimpleResourceKeys<User>[] = ['realm', 'items'];

            // @ts-expect-error a scalar column is not a resource key
            const invalid: SimpleResourceKeys<User>[] = ['name'];

            expect(keys).toBeDefined();
            expect(invalid).toBeDefined();
        });
    });

    describe('MapKeys', () => {
        it('should admit string-indexed map properties only (#1039)', () => {
            type Profile = {
                id: string,
                name: string,
                attributes?: Record<string, unknown> | null,
                settings: Record<string, string>[],
                realm: { id: string },
                bag: BagUserPermission,
            };

            const keys: MapKeys<Profile>[] = ['attributes'];

            // @ts-expect-error a scalar column is no map
            const scalar: MapKeys<Profile>[] = ['name'];
            // @ts-expect-error a record with declared keys is a resource
            const record: MapKeys<Profile>[] = ['realm'];
            // @ts-expect-error an array of maps is a JSON array column
            const array: MapKeys<Profile>[] = ['settings'];
            // @ts-expect-error an entity carrying an index signature is a resource (#789)
            const bag: MapKeys<Profile>[] = ['bag'];

            expectTypeOf<MapKeys<Profile>>().toEqualTypeOf<'attributes'>();

            expect(keys).toEqual(['attributes']);
            expect([scalar, record, array, bag]).toBeDefined();
        });
    });

    describe('WildcardKeys', () => {
        type Profile = {
            id: string,
            name: string,
            // a JSON column, or a map a key resolver mounts
            attributes?: Record<string, unknown> | null,
            // the rows of a side table (a TypeORM OneToMany), mounted as a map
            settings: { name: string, value: unknown }[],
            realm: { id: string, name: string },
            labels: Record<string, string>[],
        };

        it('should admit a map-typed and a row-typed property (#1039)', () => {
            const keys: WildcardKeys<Profile>[] = ['attributes.*', 'settings.*'];

            expectTypeOf<WildcardKeys<Profile>>().toEqualTypeOf<'attributes.*' | 'settings.*'>();
            expectTypeOf<MapEntryKeys<Profile>>().toEqualTypeOf<`attributes.${string}` | `settings.${string}`>();

            const schema = defineSchema<Profile>({
                name: 'profile',
                fields: { allowed: ['id', 'attributes.*', 'settings.*'], default: ['id', 'attributes', 'settings'] },
                filters: { allowed: ['id', 'attributes.*', 'settings.*'] },
            });

            const query = defineQuery<Profile>({ fields: ['id', 'attributes.department', 'settings.app.theme', '-settings.salary'] });

            expect(keys).toBeDefined();
            expect(schema.fields.allowed).toEqual(['id', 'attributes.*', 'settings.*']);
            expect(query.fields.value.map((field) => field.name)).toEqual(['id', 'attributes.department', 'settings.app.theme', 'settings.salary']);
        });

        it('should refuse a scalar, a record with declared keys and an array of maps', () => {
            // @ts-expect-error a scalar column has no keys
            const scalar: WildcardKeys<Profile>[] = ['name.*'];
            // @ts-expect-error a record with declared keys is a resource
            const record: WildcardKeys<Profile>[] = ['realm.*'];
            // @ts-expect-error an array of maps is a JSON array column
            const array: WildcardKeys<Profile>[] = ['labels.*'];

            // @ts-expect-error a scalar column has no keys
            defineSchema<Profile>({ name: 'profile', fields: { allowed: ['name.*'] } });
            // @ts-expect-error a record with declared keys is a resource
            defineQuery<Profile>({ fields: ['realm.secret'] });
            // @ts-expect-error the nested form still checks the fields of the rows
            defineQuery<Profile>({ fields: { settings: ['nmae'] } });

            expect([scalar, record, array]).toBeDefined();
        });

        it('should admit a filter on a key below a wildcard prefix in the flat arm', () => {
            const query = defineQuery<Profile>({
                filters: {
                    'attributes.department': 'sales',
                    'settings.app.theme': { $in: ['dark', null] },
                    'realm.name': 'x',
                },
            });

            // @ts-expect-error a record with declared keys is a resource
            defineQuery<Profile>({ filters: { 'realm.secret': 'x' } });
            // @ts-expect-error a scalar column has no keys
            defineQuery<Profile>({ filters: { 'name.first': 'x' } });
            // @ts-expect-error a declared field keeps its value type
            defineQuery<Profile>({ filters: { 'realm.name': 1 } });

            expect(collectConditionFields(query.filters)).toEqual(['attributes.department', 'settings.app.theme', 'realm.name']);
        });

        it('should keep the declared value type of a row property below a wildcard prefix', () => {
            // an undeclared key below the prefix takes any value
            const query = defineQuery<Profile>({ filters: { 'settings.salary': 1, 'settings.name': 'x' } });

            // @ts-expect-error a declared row property keeps its value type
            defineQuery<Profile>({ filters: { 'settings.name': 1 } });

            expect(collectConditionFields(query.filters)).toEqual(['settings.salary', 'settings.name']);
        });
    });

    describe('filters.relations', () => {
        it('should admit JSON array columns next to relations (#1001)', () => {
            type Row = {
                id: number,
                labels: string[],
                data: Record<string, any>[],
                tags: { id: number }[],
                name: string,
            };

            const schema = defineSchema<Row>({
                name: 'row',
                filters: { relations: ['labels', 'data', 'tags'] },
            });

            defineSchema<Row>({
                name: 'row',
                // @ts-expect-error a scalar column is neither a relation nor an array column
                filters: { relations: ['name'] },
            });

            expect(schema.filters.relations).toEqual(['labels', 'data', 'tags']);
        });
    });

    describe('FieldKeys', () => {
        it('should admit a concrete-typed json column that SimpleKeys rejects (#824)', () => {
            type Row = {
                id: string,
                name: string,
                args: { k: string }[] | null,
            };

            const keys: FieldKeys<Row>[] = ['id', 'name', 'args'];

            // @ts-expect-error a concrete-shaped json column is not a SimpleKey
            const rejected: SimpleKeys<Row>[] = ['args'];

            expect(keys).toBeDefined();
            expect(rejected).toBeDefined();
        });

        it('should union leaf columns and resource-shaped keys', () => {
            const keys: FieldKeys<Event>[] = ['id', 'data', 'meta', 'created_at', 'realm', 'user', 'items'];

            expect(keys).toBeDefined();
        });
    });

    describe('NestedKeys', () => {
        it('should traverse nullable & optional relations', () => {
            const keys: NestedKeys<Event>[] = [
                'id',
                'data',
                'meta',
                'created_at',
                'realm.id',
                'realm.name',
                'user.name',
                'user.realm.name',
                'items.name',
                'items.realm.name',
            ];

            expect(keys).toBeDefined();
        });

        it('should not recurse into JSON columns', () => {
            // @ts-expect-error a JSON column has no nested sub paths
            const invalid: NestedKeys<Event>[] = ['data.foo'];

            // @ts-expect-error an index-signature record has no nested sub paths
            const invalidTyped: NestedKeys<Event>[] = ['meta.foo'];

            expect(invalid).toBeDefined();
            expect(invalidTyped).toBeDefined();
        });
    });

    describe('SimpleResourceKeys (index-signature target, #789)', () => {
        it('should keep a relation whose target carries an index signature', () => {
            const keys: SimpleResourceKeys<BagUserPermission>[] = ['user'];

            // @ts-expect-error a scalar column is not a resource key
            const invalid: SimpleResourceKeys<BagUserPermission>[] = ['userId'];

            expect(keys).toBeDefined();
            expect(invalid).toBeDefined();
        });
    });

    describe('NestedResourceKeys', () => {
        it('should keep a relation whose target carries an index signature but not recurse into the bag (#789)', () => {
            const keys: NestedResourceKeys<BagUserPermission>[] = ['user'];

            // @ts-expect-error a bag relation target exposes no nested resource paths
            const invalid: NestedResourceKeys<BagUserPermission>[] = ['user.realm'];

            expect(keys).toBeDefined();
            expect(invalid).toBeDefined();
        });

        it('should cover nullable & optional relations (incl. nested)', () => {
            const keys: NestedResourceKeys<Event>[] = [
                'realm',
                'user',
                'user.realm',
                'user.items',
                'user.items.realm',
                'items',
                'items.realm',
            ];

            // @ts-expect-error a JSON column is not a resource key
            const invalid: NestedResourceKeys<Event>[] = ['data'];

            expect(keys).toBeDefined();
            expect(invalid).toBeDefined();
        });
    });

    describe('TypeFromNestedKeyPath', () => {
        it('should resolve value types through nullable segments', () => {
            expectTypeOf<TypeFromNestedKeyPath<Event, 'realm.name'>>().toEqualTypeOf<string>();
            expectTypeOf<TypeFromNestedKeyPath<Event, 'user.age'>>().toEqualTypeOf<number>();
            expectTypeOf<TypeFromNestedKeyPath<Event, 'items.name'>>().toEqualTypeOf<string>();
            expectTypeOf<TypeFromNestedKeyPath<Event, 'data'>>().toEqualTypeOf<Record<string, any> | null>();
        });
    });

    describe('ParameterSchema', () => {
        it('should resolve both the canonical sorts key and its deprecated alias to SortsSchema', () => {
            // regression guard for #905: both spellings must resolve to the
            // same sub-schema type, never `never`.
            expectTypeOf<ParameterSchema<'sorts', User>>().toEqualTypeOf<SortsSchema<User>>();
            expectTypeOf<ParameterSchema<'sort', User>>().toEqualTypeOf<SortsSchema<User>>();
        });
    });

    describe('defineSchema', () => {
        it('should accept nullable relations & JSON columns without casts', () => {
            const schema = defineSchema<Event>({
                name: 'event',
                fields: { allowed: ['id', 'data', 'meta'] },
                filters: { allowed: ['id', 'data'] },
                relations: { allowed: ['realm', 'user', 'items'] },
                sort: {
                    allowed: ['id', 'created_at'],
                    default: { created_at: 'DESC' },
                },
            });

            expect(schema.fields.allowed).toEqual(['id', 'data', 'meta']);
            expect(schema.filters.allowed).toEqual(['id', 'data']);
            expect(schema.relations.allowed).toEqual(['realm', 'user', 'items']);
        });

        it('should accept a relation whose target carries an index signature (#789)', () => {
            const schema = defineSchema<BagUserPermission>({ relations: { allowed: ['user'] } });

            expect(schema.relations.allowed).toEqual(['user']);
        });
    });
});
