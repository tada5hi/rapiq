/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineSchema, deriveFieldTypesFromJsonSchema } from '../../../src';

describe('src/schema/field-type/json-schema.ts', () => {
    it('should map the scalar types, formats and enums', () => {
        expect(deriveFieldTypesFromJsonSchema({
            type: 'object',
            properties: {
                name: { type: 'string' },
                email: { type: 'string', format: 'email' },
                id: { type: 'string', format: 'uuid' },
                birthday: { type: 'string', format: 'date' },
                createdAt: { type: 'string', format: 'date-time' },
                score: { type: 'number' },
                age: { type: 'integer' },
                active: { type: 'boolean' },
                role: { type: 'string', enum: ['admin', 'member'] },
                level: { enum: [1, 2, 3] },
                ratio: { enum: [1, 2.5] },
                kind: { const: 'user' },
                payload: { type: 'object', properties: { k: { type: 'string' } } },
                tags: { type: 'array', items: { type: 'string' } },
            },
        })).toEqual({
            name: { type: 'string' },
            email: { type: 'string' },
            id: { type: 'string', format: 'uuid' },
            birthday: { type: 'string', format: 'date' },
            createdAt: { type: 'string', format: 'date-time' },
            score: { type: 'number' },
            age: { type: 'integer' },
            active: { type: 'boolean' },
            role: { type: 'string', enum: ['admin', 'member'] },
            level: { type: 'integer', enum: [1, 2, 3] },
            ratio: { type: 'number', enum: [1, 2.5] },
            kind: { type: 'string', enum: ['user'] },
            payload: { type: 'json' },
            tags: { type: 'json' },
        });
    });

    it('should read through every spelling of nullable', () => {
        expect(deriveFieldTypesFromJsonSchema({
            type: 'object',
            properties: {
                a: { type: ['string', 'null'] },
                b: { type: 'integer', nullable: true },
                c: { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] },
                d: { oneOf: [{ type: 'null' }, { type: 'boolean' }] },
                e: { enum: ['x', 'y', null] },
                f: { type: ['number', 'integer'] },
            },
        })).toEqual({
            a: { type: 'string' },
            b: { type: 'integer' },
            c: { type: 'string', format: 'uuid' },
            d: { type: 'boolean' },
            e: { type: 'string', enum: ['x', 'y'] },
            f: { type: 'number' },
        });
    });

    it('should resolve local references and a single allOf branch', () => {
        expect(deriveFieldTypesFromJsonSchema({
            $ref: '#/$defs/User',
            $defs: {
                Uuid: { type: 'string', format: 'uuid' },
                User: {
                    type: 'object',
                    properties: {
                        id: { $ref: '#/$defs/Uuid' },
                        realmId: { allOf: [{ $ref: '#/definitions/Id' }] },
                    },
                },
            },
            definitions: { Id: { $ref: '#/$defs/Uuid' } },
        })).toEqual({
            id: { type: 'string', format: 'uuid' },
            realmId: { type: 'string', format: 'uuid' },
        });
    });

    it('should unwrap a single allOf branch at the root', () => {
        expect(deriveFieldTypesFromJsonSchema({
            allOf: [{ $ref: '#/$defs/User' }],
            description: 'a user',
            $defs: { User: { type: 'object', properties: { age: { type: 'integer' } } } },
        })).toEqual({ age: { type: 'integer' } });
    });

    it('should merge the keywords next to a reference or allOf branch', () => {
        expect(deriveFieldTypesFromJsonSchema({
            type: 'object',
            properties: {
                createdAt: { $ref: '#/$defs/Text', format: 'date-time' },
                id: {
                    allOf: [{ $ref: '#/$defs/Text' }], 
                    format: 'uuid', 
                    nullable: true, 
                },
                name: { $ref: '#/$defs/Text', description: 'the name' },
                conflict: { $ref: '#/$defs/Text', type: 'integer' },
                constrained: { anyOf: [{ type: 'string' }, { type: 'null' }], format: 'uuid' },
            },
            $defs: { Text: { type: 'string' } },
        })).toEqual({
            createdAt: { type: 'string', format: 'date-time' },
            id: { type: 'string', format: 'uuid' },
            name: { type: 'string' },
        });
    });

    it('should leave a property no field type describes untyped', () => {
        expect(deriveFieldTypesFromJsonSchema({
            type: 'object',
            properties: {
                union: { type: ['string', 'number'] },
                oneOf: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
                allOf: { allOf: [{ type: 'string' }, { minLength: 1 }] },
                remote: { $ref: 'https://example.com/schema.json' },
                missing: { $ref: '#/$defs/Missing' },
                cycle: { $ref: '#/$defs/Cycle' },
                mixed: { enum: ['a', 1] },
                unsafe: { enum: [2 ** 60] },
                any: {},
                never: false,
                always: true,
                nothing: { type: 'null' },
                ['__proto__']: { type: 'string' },
                'a.b': { type: 'string' },
            },
            $defs: { Cycle: { $ref: '#/$defs/Cycle' } },
        })).toEqual({});
    });

    it('should refuse an input that is no object schema', () => {
        expect(() => deriveFieldTypesFromJsonSchema({ type: 'string' })).toThrow();
        expect(() => deriveFieldTypesFromJsonSchema(null as any)).toThrow();
    });

    it('should feed defineSchema, a spread override winning', () => {
        type User = {
            id: string, 
            name: string, 
            count: number 
        };

        const schema = defineSchema<User>({
            name: 'user',
            types: {
                ...deriveFieldTypesFromJsonSchema({
                    type: 'object',
                    properties: {
                        id: { type: 'string' },
                        name: { type: 'string' },
                        count: { type: 'integer' },
                    },
                }),
                count: 'bigint',
            },
        });

        expect(schema.describe().types).toEqual({
            id: { type: 'string' },
            name: { type: 'string' },
            count: { type: 'bigint' },
        });
    });
});
