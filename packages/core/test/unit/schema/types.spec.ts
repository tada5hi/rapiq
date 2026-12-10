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
    defineSchema,
} from '../../../src';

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
                id: 'uuid',
                payload: 'json',
                args: 'json',
            },
        });

        expect(schema.types).toEqual({
            id: 'uuid',
            payload: 'json',
            args: 'json',
        });

        // @ts-expect-error an unknown key stays a type error.
        defineSchema<Job>({ types: { missing: 'string' } });
    });

    it('should describe the declared types', () => {
        const types = { id: 'uuid', 'attributes.*': 'string' } as const;
        const schema = defineSchema<Run>({ types });
        const description = schema.describe();

        expect(description.types).toEqual(types);

        description.types!.id = 'string';

        expect(schema.describe().types!.id).toBe('uuid');
    });

    it('should describe null without declared types', () => {
        expect(defineSchema<Run>({}).describe().types).toBeNull();
        expect(defineSchema<Run>({}).describe({ parameters: [Parameter.FIELDS] }).types).toBeNull();
    });

    it('should clone enum members', () => {
        const schema = defineSchema<Run>({ types: { agent: { enum: ['a', 1] } } });

        (schema.describe().types!.agent as { enum: (string | number)[] }).enum.push('b');

        expect(schema.describe().types!.agent).toEqual({ enum: ['a', 1] });
    });

    it('should look types up by exact entry, then wildcard entry', () => {
        const schema = defineSchema<Run>({ types: { id: 'uuid', 'attributes.*': 'string' } });

        expect(schema.filters.typeOf('attributes.team')).toBe('string');
        expect(schema.filters.typeOf('id')).toBe('uuid');
        expect(schema.filters.typeOf('agent')).toBeUndefined();
        expect(schema.filters.typeOf('attributes')).toBeUndefined();
        expect(schema.filters.typeOf('attributes.__proto__')).toBeUndefined();
    });

    it('should prefer an exact entry over a wildcard entry', () => {
        const schema = defineSchema<Run>({ types: { 'attributes.*': 'string', 'attributes.count': 'integer' } });

        expect(schema.filters.typeOf('attributes.count')).toBe('integer');
        expect(schema.filters.typeOf('attributes.team')).toBe('string');
    });

    it('should have no types without a declaration', () => {
        const schema = defineSchema<Run>({});

        expect(schema.types).toBeUndefined();
        expect(schema.filters.typeOf('id')).toBeUndefined();
    });

    it('should refuse an unknown type name', () => {
        expect(() => defineSchema<Run>({ types: { agent: 'text' as any } })).toThrow(SchemaError);
        expect(() => defineSchema<Run>({ types: { agent: 'text' as any } }))
            .toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID }));
    });

    it('should refuse an empty or malformed enum', () => {
        expect(() => defineSchema<Run>({ types: { agent: { enum: [] } } })).toThrow(SchemaError);
        expect(() => defineSchema<Run>({ types: { agent: { enum: [true] as any } } })).toThrow(SchemaError);
        // eslint-disable-next-line no-sparse-arrays
        expect(() => defineSchema<Run>({ types: { agent: { enum: ['a', , 'b'] as any } } })).toThrow(SchemaError);
        expect(() => defineSchema<Run>({ types: { agent: { enum: [1e20] } } })).toThrow(SchemaError);
        expect(() => defineSchema<Run>({ types: { agent: { enum: [NaN] } } })).toThrow(SchemaError);
        expect(() => defineSchema<Run>({ types: { agent: { enum: [Infinity] } } })).toThrow(SchemaError);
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
            types: { tags: 'json' },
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

        expect(scope.fieldType('agent')).toBe('string');
        expect(scope.fieldType('attempts')).toBeUndefined();
        expect(scope.fieldType('owner.name')).toBe('string');
        expect(scope.fieldType('owner.id')).toBeUndefined();
        expect(scope.fieldType('name')).toBeUndefined();

        const unbound = ResolutionScope.for(registry, Parameter.FILTERS);

        expect(unbound.fieldType('agent')).toBeUndefined();
        expect(unbound.fieldType('owner.name')).toBeUndefined();
    });
});
