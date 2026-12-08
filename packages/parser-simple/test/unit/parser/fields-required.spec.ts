/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IFields, ObjectLiteral } from '@rapiq/core';
import {
    ErrorCode,
    SchemaRegistry,
    defineSchema,
    eq,
    isBaseError,
} from '@rapiq/core';
import { SimpleFieldsParser, SimpleParser } from '../../../src';

function summarize(input: IFields) : string[] {
    return input.value.map((field) => {
        let output = `${field.operator ?? ''}${field.name}`;

        if (field.internal) {
            output += ' (internal)';
        }

        if (field.condition) {
            output += ' (condition)';
        }

        return output;
    });
}

// #1105: a schema names the columns every read fetches, whatever the
// client asked for; the fields policy still decides what it sees.
describe('src/parameter/fields/module.ts (required)', () => {
    let parser : SimpleFieldsParser;

    beforeAll(() => {
        parser = new SimpleFieldsParser();
    });

    it('should add a required column to the projection', () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'realmId'],
                default: ['id', 'name'],
                required: ['realmId'],
            },
        });

        expect(summarize(parser.parse(undefined, { schema }))).toEqual(['id', 'name', 'realmId']);
        expect(summarize(parser.parse(['name'], { schema }))).toEqual(['name', 'realmId']);
        expect(summarize(parser.parse(['realmId', 'name'], { schema }))).toEqual(['realmId', 'name']);
    });

    it('should fetch a required column the client excludes', () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'realmId'],
                required: ['realmId'],
            },
        });

        expect(summarize(parser.parse(['-realmId'], { schema }))).toEqual(['id', 'name', 'realmId']);
    });

    it('should hide a required column the allow-list leaves out', () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name'],
                required: ['realmId'],
            },
        });

        expect(summarize(parser.parse(['name'], { schema }))).toEqual(['name', 'realmId (internal)']);
        expect(summarize(parser.parse(['name'], {
            schema, 
            throwOnFailure: true, 
            strict: true, 
        })))
            .toEqual(['name', 'realmId (internal)']);
    });

    it('should hide a required column the hook denies, without failing the parse', () => {
        const validate = vi.fn((name: string) => name !== 'realmId');
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'realmId'],
                default: ['id'],
                required: ['realmId'],
                validate,
            },
        });

        expect(summarize(parser.parse(undefined, { schema, throwOnFailure: true })))
            .toEqual(['id', 'realmId (internal)']);
        expect(validate.mock.calls.map((call) => call[0])).toEqual(['id', 'realmId']);
    });

    it('should hide a required column the async hook denies', async () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'realmId'],
                default: ['id'],
                required: ['realmId'],
                validate: async (name: string) => name !== 'realmId',
            },
        });

        expect(summarize(await parser.parseAsync(undefined, { schema }))).toEqual(['id', 'realmId (internal)']);
    });

    it('should keep the condition a hook answers for a required column', () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'realmId'],
                default: ['id'],
                required: ['realmId'],
                validate: (name: string) => (name === 'realmId' ? eq('id', 1) : true),
            },
        });

        expect(summarize(parser.parse(undefined, { schema }))).toEqual(['id', 'realmId (condition)']);
    });

    it('should leave a level without a projection whole, and add to a narrowed one', () => {
        const schema = defineSchema({ fields: { required: ['realmId'] } });

        // an empty level reads as every column, the required ones included
        expect(summarize(parser.parse(undefined, { schema }))).toEqual([]);
        expect(summarize(parser.parse(['name'], { schema }))).toEqual(['name', 'realmId']);
    });

    it('should narrow a level holding only keys below a wildcard prefix', () => {
        const schema = defineSchema<ObjectLiteral>({
            fields: {
                allowed: ['id', 'realmId', 'attributes.*'],
                required: ['realmId'],
            },
        });

        expect(summarize(parser.parse(['attributes.theme'], { schema }))).toEqual(['attributes.theme', 'realmId']);
        expect(summarize(parser.parse(['attributes'], { schema }))).toEqual(['attributes', 'realmId']);
    });

    it('should hide a required column a hook rejects when the client asks for it', () => {
        const schema = defineSchema<ObjectLiteral>({
            fields: {
                allowed: ['id', 'realmId'],
                required: ['realmId'],
                validate: (name: string) => name !== 'realmId',
            },
        });

        expect(summarize(parser.parse(['id', 'realmId'], { schema }))).toEqual(['id', 'realmId (internal)']);
        // the client asked for it: the usual failure policy applies
        expect(() => parser.parse(['id', 'realmId'], { schema, throwOnFailure: true })).toThrow();
    });

    describe('relations', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema<ObjectLiteral>({
            name: 'user',
            fields: { required: ['realmId'] },
            relations: { allowed: ['realm', 'items', 'items.realm'] },
            schemaMapping: { items: 'item' },
        }));
        registry.add(defineSchema<ObjectLiteral>({
            name: 'realm',
            fields: {
                allowed: ['id', 'name'],
                default: ['id'],
                required: ['ownerId'],
            },
        }));
        registry.add(defineSchema<ObjectLiteral>({
            name: 'item',
            fields: { required: ['ownerId'] },
            relations: { allowed: ['realm'] },
        }));

        const parser = new SimpleParser(registry);
        const fieldsOf = (input: Record<string, any>) => summarize(parser.parse(input, { schema: 'user' }).fields);

        it('should add the required columns of an included relation', () => {
            expect(fieldsOf({ fields: ['id'], relations: ['realm'] }))
                .toEqual(['id', 'realm.id', 'realmId', 'realm.ownerId (internal)']);
            // a relation read whole holds its required columns already
            expect(fieldsOf({ fields: ['id'], relations: ['items'] })).toEqual(['id', 'realmId']);
        });

        it('should narrow a level holding only fields of a relation', () => {
            expect(fieldsOf({ fields: ['realm.name'], relations: ['realm'] }))
                .toEqual(['realm.name', 'realmId', 'realm.ownerId (internal)']);
        });

        it('should narrow a relation holding only fields of a deeper one', () => {
            expect(fieldsOf({ fields: ['id', 'items.realm.name'], relations: ['items', 'items.realm'] }))
                .toEqual(['id', 'items.realm.name', 'realmId', 'items.ownerId', 'items.realm.ownerId (internal)']);
        });
    });

    describe('definition', () => {
        const refused = (fn: () => unknown) => {
            let error : unknown;

            try {
                fn();
            } catch (e) {
                error = e;
            }

            expect(isBaseError(error) && error.code).toEqual(ErrorCode.KEY_INVALID);
        };

        it('should refuse a required entry that is no column name', () => {
            refused(() => defineSchema<ObjectLiteral>({ fields: { required: ['realm.id'] } }));
            refused(() => defineSchema<ObjectLiteral>({ fields: { required: ['attributes.*'] } }));
            refused(() => defineSchema<ObjectLiteral>({ fields: { required: ['__proto__'] } }));
        });

        it('should refuse a required entry that is a mapping alias', () => {
            // judged through the alias, `tenant` would be the column shown
            refused(() => defineSchema<ObjectLiteral>({
                fields: {
                    allowed: ['id', 'name', 'tenant'],
                    mapping: { realmId: 'tenant' },
                    required: ['realmId'],
                },
            }));
        });

        it('should refuse a required entry the schema declares a relation', () => {
            refused(() => defineSchema({
                fields: { required: ['realm'] },
                relations: { allowed: ['realm'] },
            }));
        });

        it('should describe the required columns', () => {
            expect(defineSchema({ fields: { required: ['realmId'] } }).describe().fields?.required)
                .toEqual(['realmId']);
            expect(defineSchema({}).describe().fields?.required).toBeNull();
        });
    });
});
