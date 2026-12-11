/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    FieldsSchema,
    FiltersSchema,
    PaginationSchema,
    RelationsSchema,
    SchemaRegistry,
    SortSchema,
    defineFieldsSchema,
    defineFiltersSchema,
    defineSchema,
    defineSortsSchema,
} from '../../../src';
import type { FieldsOptions } from '../../../src';
import type { User } from '../../data/type';

describe('src/schema/*.ts', () => {
    describe('normalization', () => {
        it('should instantiate a sub-schema per parameter', () => {
            const schema = defineSchema<User>({});

            expect(schema.fields).toBeInstanceOf(FieldsSchema);
            expect(schema.filters).toBeInstanceOf(FiltersSchema);
            expect(schema.pagination).toBeInstanceOf(PaginationSchema);
            expect(schema.relations).toBeInstanceOf(RelationsSchema);
            expect(schema.sort).toBeInstanceOf(SortSchema);
        });

        it('should normalize plain parameter options into sub-schemas', () => {
            const schema = defineSchema<User>({
                fields: { allowed: ['id', 'name'] },
                pagination: { maxLimit: 50 },
            });

            expect(schema.fields.allowed).toEqual(['id', 'name']);
            expect(schema.fields.allowedIsUndefined).toBe(false);
            expect(schema.pagination.maxLimit).toBe(50);
        });

        it('should adopt a copy of a pre-built sub-schema instance', () => {
            const fields = defineFieldsSchema<User>({ allowed: ['id'] });
            const schema = defineSchema<User>({ name: 'user', fields });

            expect(schema.fields).not.toBe(fields);
            expect(schema.fields).toBeInstanceOf(FieldsSchema);
            expect(schema.fields.allowed).toEqual(['id']);
            expect(schema.fields.name).toBe('user');
            expect(fields.name).toBeUndefined();
        });

        it('should keep the options of two schemas sharing a sub-schema instance apart', () => {
            const filters = defineFiltersSchema<User>({ allowed: ['id', 'name'] });
            const sorts = defineSortsSchema<User>({ allowed: ['id', 'name'] });
            const a = defineSchema<User>({
                name: 'a',
                throwOnFailure: true,
                strict: true,
                types: { name: 'string' },
                indexes: [['id']],
                filters,
                sorts,
            });
            const b = defineSchema<User>({
                name: 'b',
                types: { name: { type: 'string', format: 'uuid' } },
                filters,
                sorts,
            });

            expect(a.filters.name).toBe('a');
            expect(a.filters.throwOnFailure).toBe(true);
            expect(a.filters.strict).toBe(true);
            expect(a.filters.typeOf('name')).toEqual({ type: 'string' });
            expect(a.filters.indexes).toEqual([['id']]);
            expect(a.sorts.indexes).toEqual([['id']]);

            expect(b.filters.name).toBe('b');
            expect(b.filters.throwOnFailure).toBeUndefined();
            expect(b.filters.strict).toBeUndefined();
            expect(b.filters.typeOf('name')).toEqual({ type: 'string', format: 'uuid' });
            expect(b.filters.indexes).toEqual([]);

            expect(filters.name).toBeUndefined();
            expect(filters.throwOnFailure).toBeUndefined();
            expect(filters.typeOf('name')).toBeUndefined();
            expect(filters.indexes).toEqual([]);
        });

        it('should not write into a plain options object two schemas share', () => {
            const fields : FieldsOptions<User> = { allowed: ['id'] };
            const a = defineSchema<User>({
                name: 'a',
                throwOnFailure: true,
                fields,
            });
            const b = defineSchema<User>({ name: 'b', fields });

            expect(fields).toEqual({ allowed: ['id'] });
            expect(a.fields.throwOnFailure).toBe(true);
            expect(b.fields.throwOnFailure).toBeUndefined();
        });

        it('should restamp only its own copy when a schema is renamed', () => {
            const filters = defineFiltersSchema<User>({});
            const a = defineSchema<User>({ name: 'a', filters });
            const b = defineSchema<User>({ name: 'b', filters });

            a.name = 'renamed';

            expect(a.filters.name).toBe('renamed');
            expect(b.filters.name).toBe('b');
        });

        it('should derive the sort allow-list from default keys', () => {
            const schema = defineSchema<User>({ sort: { default: { name: 'DESC' } } });

            expect(schema.sort.defaultKeys).toEqual(['name']);
            expect(schema.sort.allowedIsUndefined).toBe(false);
            expect(schema.sort.allowed).toContain('name');
        });

        it('should normalize the filters caseSensitive opt-out list', () => {
            const schema = defineSchema<User>({ filters: { caseSensitive: ['id'] } });

            expect(schema.filters.caseSensitive).toEqual(['id']);
            expect(defineSchema<User>({}).filters.caseSensitive).toEqual([]);
        });
    });

    describe('extendSchemasOptions', () => {
        it('should propagate the schema name to every sub-schema', () => {
            const schema = defineSchema<User>({ name: 'user' });

            expect(schema.fields.name).toBe('user');
            expect(schema.filters.name).toBe('user');
            expect(schema.pagination.name).toBe('user');
            expect(schema.relations.name).toBe('user');
            expect(schema.sort.name).toBe('user');
        });

        it('should propagate throwOnFailure to sub-schemas that do not set it', () => {
            const schema = defineSchema<User>({ throwOnFailure: true });

            expect(schema.fields.throwOnFailure).toBe(true);
            expect(schema.filters.throwOnFailure).toBe(true);
            expect(schema.sort.throwOnFailure).toBe(true);
        });

        it('should not override a throwOnFailure explicitly set on a sub-schema', () => {
            const fields = defineFieldsSchema<User>({ throwOnFailure: false });
            const schema = defineSchema<User>({ throwOnFailure: true, fields });

            expect(schema.fields.throwOnFailure).toBe(false);
            expect(schema.filters.throwOnFailure).toBe(true);
        });

        it('should leave throwOnFailure undefined when unset at the schema level', () => {
            const schema = defineSchema<User>({});

            expect(schema.fields.throwOnFailure).toBeUndefined();
            expect(schema.sort.throwOnFailure).toBeUndefined();
        });

        it('should propagate strict to sub-schemas that do not set it', () => {
            const schema = defineSchema<User>({ strict: true });

            expect(schema.fields.strict).toBe(true);
            expect(schema.filters.strict).toBe(true);
            expect(schema.relations.strict).toBe(true);
            expect(schema.sort.strict).toBe(true);
        });

        it('should not override a strict explicitly set on a sub-schema', () => {
            const fields = defineFieldsSchema<User>({ strict: false });
            const schema = defineSchema<User>({ strict: true, fields });

            expect(schema.fields.strict).toBe(false);
            expect(schema.filters.strict).toBe(true);
        });
    });

    describe('name', () => {
        it('should restamp every sub-schema when the name is reassigned', () => {
            const schema = defineSchema<User>({ name: 'before' });

            schema.name = 'after';

            expect(schema.name).toBe('after');
            expect(schema.fields.name).toBe('after');
            expect(schema.filters.name).toBe('after');
            expect(schema.pagination.name).toBe('after');
            expect(schema.relations.name).toBe('after');
            expect(schema.sorts.name).toBe('after');
        });

        it('should restamp every sub-schema when a name is assigned for the first time', () => {
            const schema = defineSchema<User>({});

            schema.name = 'user';

            expect(schema.fields.name).toBe('user');
            expect(schema.sorts.name).toBe('user');
        });

        it('should clear the sub-schema name when the name is unset', () => {
            const schema = defineSchema<User>({ name: 'user' });

            schema.name = undefined;

            expect(schema.name).toBeUndefined();
            expect(schema.fields.name).toBeUndefined();
            expect(schema.sorts.name).toBeUndefined();
        });

        it('should let a renamed schema resolve through the registry again', () => {
            const registry = new SchemaRegistry();
            const schema = defineSchema<User>({ name: 'before' });

            schema.name = 'after';
            registry.add(schema);

            // the sub-schema names are what a ResolutionScope resolves back through
            expect(registry.get(schema.fields.name as string)).toBe(schema);
            expect(registry.get(schema.sorts.name as string)).toBe(schema);
        });
    });
});
