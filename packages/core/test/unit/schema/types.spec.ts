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
    SchemaError,
    SchemaRegistry,
    defineFiltersSchema,
    defineSchema,
} from '../../../src';
import type { FieldType } from '../../../src';

type Owner = {
    id: string,
    name: string,
};

type Run = {
    id: string,
    agent: string,
    attempts: number,
    tags: string[],
    attributes: Record<string, any>,
    owner: Owner,
};

describe('src/schema (types)', () => {
    it('should accept the column keys fields.allowed takes, an object or record-array column included', () => {
        type Job = {
            id: string,
            payload: { k: string },
            args: { k: string }[],
        };

        const schema = defineSchema<Job>({
            fields: { allowed: ['id', 'payload', 'args'] },
            types: {
                id: { type: 'string', format: 'uuid' },
                payload: 'json',
                args: 'json',
            },
        });

        expect(schema.types).toEqual({
            id: { type: 'string', format: 'uuid' },
            payload: { type: 'json' },
            args: { type: 'json' },
        });

        // @ts-expect-error an unknown key stays a type error.
        defineSchema<Job>({ types: { missing: 'string' } });

        const declared : FieldType = {
            type: 'string',
            format: 'uuid',
            // @ts-expect-error a format and an enum never go together.
            enum: ['x'],
        };

        expect(() => defineSchema<Job>({ types: { id: declared } })).toThrow();
    });

    it('should describe the declared types', () => {
        const schema = defineSchema<Run>({
            types: {
                id: { type: 'string', format: 'uuid' },
                agent: { type: 'string', format: undefined },
                attempts: { type: 'integer', enum: [1, 2] },
                'attributes.*': 'string',
            },
        });
        const description = schema.describe();

        expect(description.types).toEqual({
            id: { type: 'string', format: 'uuid' },
            agent: { type: 'string' },
            attempts: { type: 'integer', enum: [1, 2] },
            'attributes.*': { type: 'string' },
        });
        expect(Object.keys(description.types!.agent!)).toEqual(['type']);

        description.types!.id = { type: 'string' };

        expect(schema.describe().types!.id).toEqual({ type: 'string', format: 'uuid' });
    });

    it('should describe null without declared types', () => {
        expect(defineSchema<Run>({}).describe().types).toBeNull();
        expect(defineSchema<Run>({}).describe({ parameters: [Parameter.FIELDS] }).types).toBeNull();
    });

    it('should clone enum members', () => {
        const input : [string, ...string[]] = ['a', 'c'];
        const schema = defineSchema<Run>({ types: { agent: { type: 'string', enum: input } } });

        input.push('d');
        (schema.describe().types!.agent as { enum: string[] }).enum.push('b');

        expect(schema.describe().types!.agent).toEqual({ type: 'string', enum: ['a', 'c'] });
    });

    it('should look types up by exact entry, then wildcard entry', () => {
        const schema = defineSchema<Run>({ types: { id: { type: 'string', format: 'uuid' }, 'attributes.*': 'string' } });

        expect(schema.filters.typeOf('attributes.team')).toEqual({ type: 'string' });
        expect(schema.filters.typeOf('id')).toEqual({ type: 'string', format: 'uuid' });
        expect(schema.filters.typeOf('agent')).toBeUndefined();
        expect(schema.filters.typeOf('attributes')).toBeUndefined();
        expect(schema.filters.typeOf('attributes.__proto__')).toBeUndefined();
    });

    it('should prefer an exact entry over a wildcard entry', () => {
        const schema = defineSchema<Run>({ types: { 'attributes.*': 'string', 'attributes.count': 'integer' } });

        expect(schema.filters.typeOf('attributes.count')).toEqual({ type: 'integer' });
        expect(schema.filters.typeOf('attributes.team')).toEqual({ type: 'string' });
    });

    it('should have no types without a declaration', () => {
        const schema = defineSchema<Run>({});

        expect(schema.types).toBeUndefined();
        expect(schema.filters.typeOf('id')).toBeUndefined();
    });

    it('should not keep the types of the schema an adopted filters schema came from', () => {
        const source = defineSchema<Run>({ types: { attempts: 'integer' } });
        const adopting = defineSchema<Run>({ filters: source.filters });

        expect(adopting.filters.types).toBeUndefined();
        expect(adopting.filters.typeOf('attempts')).toBeUndefined();
        expect(source.filters.typeOf('attempts')).toEqual({ type: 'integer' });

        const retyped = defineSchema<Run>({ types: { agent: 'string' }, filters: source.filters });

        expect(retyped.filters.typeOf('attempts')).toBeUndefined();
        expect(retyped.filters.typeOf('agent')).toEqual({ type: 'string' });
    });

    it('should clear types set on a standalone filters schema once a schema adopts it', () => {
        const filters = defineFiltersSchema<Run>({});

        filters.setTypes({ attempts: { type: 'integer' } });

        const schema = defineSchema<Run>({ filters });

        expect(schema.filters.types).toBeUndefined();
        expect(schema.filters.typeOf('attempts')).toBeUndefined();
    });

    it('should refuse an unknown type name', () => {
        expect(() => defineSchema<Run>({ types: { agent: 'text' as any } })).toThrow(SchemaError);
        expect(() => defineSchema<Run>({ types: { agent: 'text' as any } }))
            .toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID }));
    });

    it.each([
        { enum: ['a'] },
        { type: 'string', enum: [] },
        { type: 'string', enum: [true] },
        // eslint-disable-next-line no-sparse-arrays
        { type: 'string', enum: ['a', , 'b'] },
        { type: 'string', enum: ['a', 1] },
        { type: 'string', enum: 'a' },
        { type: 'number', enum: ['1'] },
        { type: 'number', enum: [1e20] },
        { type: 'number', enum: [NaN] },
        { type: 'number', enum: [Infinity] },
        { type: 'integer', enum: [1.5] },
        { type: 'integer', enum: [2 ** 53] },
        { type: 'bigint', enum: [1] },
        { type: 'boolean', enum: [true] },
        { type: 'date', enum: ['2024-01-01'] },
        { type: 'json', enum: ['a'] },
        { type: 'number', format: 'date' },
        { type: 'date', format: 'date' },
        { type: 'string', format: 'email' },
        {
            type: 'string', 
            format: 'uuid', 
            enum: ['a'], 
        },
        { type: 'string', formats: 'uuid' },
        { type: 'string', nullable: true },
        { type: 'uuid' },
        { type: 'text' },
        {},
        'uuid',
        null,
        ['string'],
    ])('should refuse the malformed type %o', (type) => {
        expect(() => defineSchema<Run>({ types: { agent: type as any } }))
            .toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID }));
    });

    it.each([
        { type: 'string' },
        { type: 'string', format: 'date' },
        { type: 'string', format: 'date-time' },
        { type: 'string', format: 'uuid' },
        { type: 'string', enum: ['', 'a'] },
        { type: 'number', enum: [1.5, -2] },
        { type: 'integer', enum: [1, Number.MAX_SAFE_INTEGER] },
        { type: 'integer', enum: undefined },
        { type: 'bigint' },
        { type: 'boolean' },
        { type: 'date' },
        { type: 'json' },
    ])('should accept the type %o', (type) => {
        expect(() => defineSchema<Run>({ types: { agent: type as any } })).not.toThrow();
    });

    it('should refuse a malformed wildcard key', () => {
        expect(() => defineSchema<Run>({ types: { 'attributes*': 'string' } as any })).toThrow(SchemaError);
    });

    it('should refuse a typed array column unless it is json', () => {
        expect(() => defineSchema<Run>({
            filters: { arrays: ['tags'] },
            types: { tags: 'string' },
        })).toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID }));

        expect(() => defineSchema<Run>({
            filters: { arrays: ['tags'] },
            types: { tags: { type: 'string', format: 'uuid' } },
        })).toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID }));

        expect(() => defineSchema<Run>({
            filters: { arrays: ['tags'] },
            types: { tags: 'json' },
        })).not.toThrow();

        expect(() => defineSchema<Run>({
            filters: { arrays: ['tags'] },
            types: { tags: { type: 'json' } },
        })).not.toThrow();
    });

    it('should tell field types through the schema owning a canonical key', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema<Run>({
            name: 'run',
            types: { agent: 'string' },
            schemaMapping: { owner: 'owner' },
        }));
        registry.add(defineSchema<Owner>({
            name: 'owner',
            types: { name: 'string' },
        }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'run');

        expect(scope.fieldType('agent')).toEqual({ type: 'string' });
        expect(scope.fieldType('attempts')).toBeUndefined();
        expect(scope.fieldType('owner.name')).toEqual({ type: 'string' });
        expect(scope.fieldType('owner.id')).toBeUndefined();
        expect(scope.fieldType('name')).toBeUndefined();

        const unbound = ResolutionScope.for(registry, Parameter.FILTERS);

        expect(unbound.fieldType('agent')).toBeUndefined();
        expect(unbound.fieldType('owner.name')).toBeUndefined();
    });
});
