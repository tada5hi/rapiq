/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Filter,
    FilterFieldOperator,
    SchemaError,
    SchemaRegistry,
    defineSchema,
    normalizeFieldType,
} from '@rapiq/core';
import type { FieldType } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { Datamodel, DatamodelField } from '../../../src';
import {
    assertSchemaMatchesModel,
    defineSchemaRegistryWithDatamodel,
    defineSchemaWithModel,
} from '../../../src';

const field = (
    name: string,
    type: string,
    extra: Partial<DatamodelField> = {},
) : DatamodelField => ({
    name,
    kind: 'scalar',
    isList: false,
    isRequired: true,
    type,
    ...extra,
});

/**
 * Shaped like `Prisma.dmmf.datamodel`: enums next to the models, the
 * native type of a field as `[name, args]`.
 */
const datamodel : Datamodel = {
    models: [
        {
            name: 'Sample',
            fields: [
                field('id', 'Int', { isId: true }),
                field('name', 'String'),
                field('token', 'String', { nativeType: ['Uuid', []] }),
                field('code', 'String', { nativeType: ['VarChar', ['36']] }),
                field('age', 'Int'),
                field('score', 'Float'),
                field('active', 'Boolean'),
                field('created_at', 'DateTime'),
                field('born_on', 'DateTime', { nativeType: ['Date', []] }),
                field('payload', 'Json'),
                field('items', 'Json'),
                field('lines', 'String'),
                field('status', 'Status', { kind: 'enum' }),
                field('flavor', 'Flavor', { kind: 'enum' }),
                field('big', 'BigInt'),
                // mysql's unsigned 64-bit column: exact as a `bigint` up to 2^63 - 1
                field('ubig', 'BigInt', { nativeType: ['UnsignedBigInt', []] }),
                field('price', 'Decimal'),
                field('blob', 'Bytes'),
                field('tags', 'String', { isList: true }),
                field('realm_id', 'Int'),
                {
                    name: 'realm',
                    kind: 'object',
                    isList: false,
                    isRequired: true,
                    type: 'Realm',
                },
            ],
        },
        {
            name: 'Realm',
            fields: [
                field('id', 'Int', { isId: true }),
            ],
        },
    ],
    enums: [
        { name: 'Status', values: [{ name: 'draft' }, { name: 'published' }] },
    ],
};

function normalize(input: Record<string, FieldType>) {
    return Object.fromEntries(Object.entries(input).map(([key, type]) => [key, normalizeFieldType(type)]));
}

const DERIVED = normalize({
    id: 'integer',
    name: 'string',
    token: { type: 'string', format: 'uuid' },
    code: 'string',
    age: 'integer',
    score: 'number',
    active: 'boolean',
    created_at: 'date',
    born_on: { type: 'string', format: 'date' },
    payload: 'json',
    items: 'json',
    lines: 'string',
    status: { type: 'string', enum: ['draft', 'published'] },
    big: 'bigint',
    ubig: 'bigint',
    realm_id: 'integer',
});

describe('src/schema (types)', () => {
    it('should derive the field types of the model fields', () => {
        const schema = defineSchemaWithModel(datamodel, 'Sample', { types: 'inherit' });

        expect(schema.types).toEqual(DERIVED);
    });

    it('should keep a value past 2^53 of an unsigned 64-bit column exact and refuse one past 2^63 - 1', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchemaWithModel(datamodel, 'Sample', {
            name: 'sample',
            types: 'inherit',
            throwOnFailure: true,
            filters: { allowed: ['ubig'] },
        }));

        const parser = new SimpleParser(registry);

        expect(parser.parse({ filters: { ubig: '9007199254740993' } }, { schema: 'sample' }).filters.value)
            .toEqual([new Filter(FilterFieldOperator.EQUAL, 'ubig', 9007199254740993n)]);
        expect(() => parser.parse({ filters: { ubig: '18446744073709551615' } }, { schema: 'sample' }))
            .toThrowError(expect.objectContaining({
                code: ErrorCode.INPUT_REJECTED,
                issues: [expect.objectContaining({ code: ErrorCode.FILTER_VALUE_TYPE_INVALID })],
            }));
    });

    it('should derive the enum types of a runtime datamodel', () => {
        // a client's runtime datamodel keys models and enums by name
        const runtime = {
            models: { Sample: { fields: datamodel.models[0]!.fields } },
            enums: { Status: { values: [{ name: 'draft' }, { name: 'published' }] } },
        };

        const schema = defineSchemaWithModel(runtime, 'Sample', { types: 'inherit' });

        expect(schema.types).toEqual(DERIVED);
    });

    it('should leave enum fields untyped without the datamodel enums', () => {
        const schema = defineSchemaWithModel(
            { models: datamodel.models },
            'Sample',
            { types: 'inherit' },
        );

        expect(schema.types!.status).toBeUndefined();
        expect(schema.types!.name).toEqual({ type: 'string' });
    });

    it('should keep only json types for the filters arrays entries', () => {
        const schema = defineSchemaWithModel(datamodel, 'Sample', {
            types: 'inherit',
            filters: { arrays: ['items', 'lines'] },
        });

        expect(schema.types!.items).toEqual({ type: 'json' });
        expect(schema.types!.lines).toBeUndefined();
        expect(schema.types!.name).toEqual({ type: 'string' });
    });

    it('should derive the field types through the registry options', () => {
        const registry = defineSchemaRegistryWithDatamodel(datamodel, { schemas: { sample: { types: 'inherit' } } });

        expect(registry.get('sample')!.types).toEqual(DERIVED);
        expect(registry.get('realm')!.types).toBeUndefined();
    });

    it('should leave the types undeclared without the option', () => {
        const schema = defineSchemaWithModel(datamodel, 'Sample');

        expect(schema.types).toBeUndefined();
    });

    it('should use an explicit map as given', () => {
        const schema = defineSchemaWithModel(datamodel, 'Sample', { types: { name: { type: 'string', format: 'uuid' } } });

        expect(schema.types).toEqual({ name: { type: 'string', format: 'uuid' } });
    });

    it('should refuse a declared type contradicting the field', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { age: 'string' },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample'))
            .toThrow(SchemaError);
        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample'))
            .toThrowError(expect.objectContaining({
                code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
                mismatches: [{
                    key: 'age',
                    type: { type: 'string' },
                    column: { type: 'integer' },
                }],
            }));
    });

    it('should refuse date declared on a string column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { name: 'date' },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample')).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [{
                key: 'name',
                type: { type: 'date' },
                column: { type: 'string' },
            }],
        }));
    });

    it('should report every contradicting declared type at once', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { age: 'string', name: 'boolean' },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample')).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [
                expect.objectContaining({ key: 'age' }),
                expect.objectContaining({ key: 'name' }),
            ],
        }));
    });

    it('should accept json declared for a filters arrays entry on a String field', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { lines: 'json' },
            filters: { arrays: ['lines'] },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample')).not.toThrow();

        const unlisted = defineSchema({
            name: 'sample',
            types: { lines: 'json' },
        });

        expect(() => assertSchemaMatchesModel(unlisted, datamodel, 'Sample')).toThrow(SchemaError);
    });

    it('should refuse an enum member the datamodel enum lacks', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { status: { type: 'string', enum: ['draft', 'archived'] } },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample'))
            .toThrow(SchemaError);
    });

    it('should accept a declared type matching or narrowing the field', () => {
        const schema = defineSchema({
            name: 'sample',
            types: {
                age: 'integer',
                score: 'integer',
                name: { type: 'string', format: 'uuid' },
                status: { type: 'string', enum: ['draft'] },
                created_at: { type: 'string', format: 'date-time' },
                born_on: { type: 'string', format: 'date' },
            },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample')).not.toThrow();
    });

    it('should refuse date declared on a calendar day field', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { born_on: 'date' },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample')).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [{
                key: 'born_on',
                type: { type: 'date' },
                column: { type: 'string', format: 'date' },
            }],
        }));
    });

    it('should refuse a declared type widening a BigInt field', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { big: 'string' },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample')).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [{
                key: 'big',
                type: { type: 'string' },
                column: { type: 'bigint' },
            }],
        }));
    });

    it('should accept integer declared on a BigInt field', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { big: 'integer' },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample')).not.toThrow();
    });

    it('should accept any declaration on a field without a derived type', () => {
        const schema = defineSchema({
            name: 'sample',
            types: {
                price: 'number',
                blob: 'string',
                tags: 'json',
                flavor: { type: 'string', enum: ['vanilla'] },
            },
        });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample')).not.toThrow();
    });

    it('should accept the derived types', () => {
        const schema = defineSchemaWithModel(datamodel, 'Sample', { types: 'inherit' });

        expect(() => assertSchemaMatchesModel(schema, datamodel, 'Sample')).not.toThrow();
    });
});
