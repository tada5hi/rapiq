/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Parameter,
    SchemaRegistry,
    defineSchema,
    eq,
} from '@rapiq/core';
import type { IFields } from '@rapiq/core';
import { SimpleFieldsParser, SimpleParser } from '../../../src';

const secretCondition = eq('id', 1);

function fieldNames(input: IFields) : string[] {
    return input.value.map((field) => field.name);
}

function acceptAllBut(...denied: string[]) {
    return (names: string[]) => Object.fromEntries(
        names.map((name) => [name, !denied.includes(name)]),
    );
}

// #1017: a visibility gate applies to every field the response will contain,
// whether the client named it or the schema expanded it.
describe('src/parameter/fields/module.ts (implicit projection)', () => {
    let parser : SimpleFieldsParser;

    beforeAll(() => {
        parser = new SimpleFieldsParser();
    });

    it('should run validateMany on the allow-list expansion', () => {
        const validateMany = vi.fn(acceptAllBut('secret'));
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'secret'],
                validateMany,
            },
        });

        const output = parser.parse(undefined, { schema });

        expect(fieldNames(output)).toEqual(['id', 'name']);
        expect(validateMany).toHaveBeenCalledTimes(1);
        expect(validateMany).toHaveBeenCalledWith(['id', 'name', 'secret'], undefined, {
            parameter: Parameter.FIELDS,
            path: '',
            schema: undefined,
        });
    });

    it('should run validate on the default projection', () => {
        const validate = vi.fn((name: string) => name !== 'secret');
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'secret', 'email'],
                default: ['id', 'secret'],
                validate,
            },
        });

        expect(fieldNames(parser.parse(undefined, { schema }))).toEqual(['id']);
        expect(validate.mock.calls.map((call) => call[0])).toEqual(['id', 'secret']);
    });

    it('should run the hooks on the async path', async () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'secret'],
                validate: async (name: string) => name !== 'secret',
            },
        });

        expect(fieldNames(await parser.parseAsync(undefined, { schema }))).toEqual(['id', 'name']);
    });

    it('should pass the parse context to the hook', () => {
        const schema = defineSchema<Record<string, any>, { admin: boolean }>({
            fields: {
                allowed: ['id', 'secret'],
                validate: (name, ctx) => name !== 'secret' || !!ctx?.admin,
            },
        });

        expect(fieldNames(parser.parse(undefined, { schema, context: { admin: false } }))).toEqual(['id']);
        expect(fieldNames(parser.parse(undefined, { schema, context: { admin: true } }))).toEqual(['id', 'secret']);
    });

    it('should validate the names an include modifier adds from the defaults', () => {
        const validateMany = vi.fn(acceptAllBut('secret'));
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'secret', 'email'],
                default: ['id', 'secret'],
                validateMany,
            },
        });

        const output = parser.parse(['+email'], { schema });

        expect(fieldNames(output)).toEqual(['id', 'email']);
        // one batch: the client's name first, then the implicit ones
        expect(validateMany).toHaveBeenCalledTimes(1);
        expect(validateMany.mock.calls[0][0]).toEqual(['email', 'id', 'secret']);
    });

    it('should validate what an exclude modifier leaves of the expansion', () => {
        const validateMany = vi.fn(acceptAllBut('secret'));
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'secret'],
                validateMany,
            },
        });

        expect(fieldNames(parser.parse(['-name'], { schema }))).toEqual(['id']);
        expect(validateMany.mock.calls[0][0]).toEqual(['id', 'secret']);
    });

    it('should attach a condition verdict to an implicit field', () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'secret'],
                validate: (name: string) => (name === 'secret' ? secretCondition : true),
            },
        });

        const output = parser.parse(undefined, { schema });

        expect(fieldNames(output)).toEqual(['id', 'secret']);
        expect(output.value[1].condition).toBe(secretCondition);
    });

    it('should drop an implicit rejection silently under throwOnFailure', () => {
        const schema = defineSchema({
            throwOnFailure: true,
            fields: {
                allowed: ['id', 'secret'],
                validate: (name: string) => name !== 'secret',
            },
        });

        // the client never asked for `secret`: denying it is not a client error
        expect(fieldNames(parser.parse(undefined, { schema }))).toEqual(['id']);
    });

    it('should still throw for a rejected name the client requested', () => {
        const schema = defineSchema({
            throwOnFailure: true,
            fields: {
                allowed: ['id', 'secret'],
                default: ['id'],
                validate: (name: string) => name !== 'secret',
            },
        });

        expect(() => parser.parse(['secret'], { schema })).toThrow();
    });

    it('should validate the fallback projection once a rejection empties the selection', () => {
        const validate = vi.fn((name: string) => name !== 'secret' && name !== 'token');
        const schema = defineSchema({
            fields: {
                allowed: ['secret', 'token', 'id'],
                validate,
            },
        });

        expect(fieldNames(parser.parse(['secret'], { schema }))).toEqual(['id']);
        // the name the first pass denied is not asked about again
        expect(validate.mock.calls.map((call) => call[0])).toEqual(['secret', 'token', 'id']);
    });

    it('should validate the default projection of an included relation', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            fields: { default: ['id'] },
            relations: { allowed: ['items'] },
            schemaMapping: { items: 'item' },
        }));
        registry.add(defineSchema({
            name: 'item',
            fields: {
                allowed: ['id', 'secret'],
                validate: (name: string) => name !== 'secret',
            },
        }));

        const query = new SimpleParser(registry).parse({ relations: ['items'] }, { schema: 'user' });

        expect(fieldNames(query.fields)).toEqual(['id', 'items.id']);
    });
});
