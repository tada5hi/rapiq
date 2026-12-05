/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IFields, ObjectLiteral } from '@rapiq/core';
import {
    ErrorCode,
    ErrorMessage,
    Parameter,
    Relation,
    Relations,
    SchemaRegistry,
    defineSchema,
    eq,
} from '@rapiq/core';
import { SimpleFieldsParser, SimpleParser } from '../../../src';
import { expectRejected } from '../../data';

const secretCondition = eq('id', 1);

function fieldNames(input: IFields) : string[] {
    return input.value.map((field) => field.name);
}

function acceptAllBut(...denied: string[]) {
    return (names: string[]) => Object.fromEntries(
        names.map((name) => [name, !denied.includes(name)]),
    );
}

// #1017: the fields hook judges every field the response will contain,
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
                validate: (name: string, ctx: { admin: boolean }) => name !== 'secret' || !!ctx?.admin,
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
        expect(validateMany.mock.calls[0]?.[0]).toEqual(['email', 'id', 'secret']);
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
        expect(validateMany.mock.calls[0]?.[0]).toEqual(['id', 'secret']);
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
        expect(output.value[1]?.condition).toBe(secretCondition);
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

    describe('fail closed', () => {
        // an empty fields level reads as "every column" in every backend (an
        // include without a fieldset hydrates whole), so a hook that denies a
        // whole level must refuse the parse rather than widen it.
        const rejection = (name: string) => ({
            code: ErrorCode.KEY_VALIDATE_REJECTED,
            message: ErrorMessage.keyValidateRejected(name),
        });

        it('should refuse when the hooks deny the whole default projection', () => {
            const schema = defineSchema({
                fields: {
                    allowed: ['id', 'secret'],
                    default: ['secret'],
                    validate: (name: string) => name !== 'secret',
                },
            });

            expectRejected(() => parser.parse(undefined, { schema }), rejection('secret'));
        });

        it('should refuse on the async path too', async () => {
            const schema = defineSchema({
                fields: {
                    allowed: ['id', 'secret'],
                    default: ['secret'],
                    validate: async (name: string) => name !== 'secret',
                },
            });

            await expect(parser.parseAsync(undefined, { schema })).rejects.toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });

        it('should refuse through the query parser', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                fields: {
                    allowed: ['id', 'secret'],
                    default: ['secret'],
                    validate: (name: string) => name !== 'secret',
                },
            }));

            expectRejected(
                () => new SimpleParser(registry).parse({}, { schema: 'user' }),
                rejection('secret'),
            );
        });

        it('should never hand back a field the client excluded', () => {
            const schema = defineSchema({
                fields: {
                    allowed: ['id', 'name', 'secret'],
                    validate: (name: string) => name === 'name',
                },
            });

            // the hooks deny everything `-name` leaves; re-deriving the
            // input-less projection would bring `name` back.
            expectRejected(() => parser.parse(['-name'], { schema }), rejection('id'));
        });

        it('should refuse when the fallback is denied too', () => {
            const schema = defineSchema({
                fields: {
                    allowed: ['id', 'secret'],
                    validate: () => false,
                },
            });

            expectRejected(() => parser.parse(['secret'], { schema }), rejection('id'));
        });

        it('should refuse when the hooks empty the projection of an included relation', () => {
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
                    allowed: ['secret'],
                    validate: (name: string) => name !== 'secret',
                },
            }));

            const scoped = new SimpleFieldsParser(registry);
            const relations = new Relations([new Relation('items')]);

            expectRejected(
                () => scoped.parse(undefined, { schema: 'user', relations }),
                rejection('items.secret'),
            );
            expectRejected(
                () => scoped.parse({ items: ['secret'] }, { schema: 'user', relations }),
                rejection('items.secret'),
            );
        });

        it('should keep a level that a condition verdict accepts', () => {
            const schema = defineSchema({
                fields: {
                    allowed: ['secret'],
                    validate: () => secretCondition,
                },
            });

            expect(fieldNames(parser.parse(undefined, { schema }))).toEqual(['secret']);
        });

        it('should record an already reported rejection once', () => {
            const schema = defineSchema({
                throwOnFailure: true,
                fields: {
                    allowed: ['id', 'secret'],
                    validate: () => false,
                },
            });

            let error : any;

            try {
                parser.parse(['secret'], { schema });
            } catch (e) {
                error = e;
            }

            const paths = (error?.issues ?? []).map((issue: any) => issue.path?.join('.'));

            expect(paths.filter((path: string) => path === 'secret')).toHaveLength(1);
        });
    });

    describe('dotted defaults and excludes', () => {
        function buildDottedRegistry(itemHook: (name: string) => boolean) : SchemaRegistry {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'item',
                fields: {
                    allowed: ['id', 'secret'], 
                    default: ['id'], 
                    validate: itemHook, 
                },
            }));
            registry.add(defineSchema<ObjectLiteral>({
                name: 'user',
                fields: { allowed: ['id', 'items.secret'], default: ['id', 'items.secret'] },
                relations: { allowed: ['items'] },
                schemaMapping: { items: 'item' },
            }));

            return registry;
        }

        it('should judge a dotted default by the related schema\'s hook', () => {
            const itemHook = vi.fn((name: string) => name !== 'secret');
            const registry = buildDottedRegistry(itemHook);
            const parser = new SimpleParser(registry);

            const query = parser.parse({ relations: ['items'] }, { schema: 'user' });

            expect(fieldNames(query.fields)).toEqual(['id', 'items.id']);
            expect(itemHook).toHaveBeenCalledWith('secret', undefined, expect.objectContaining({ path: 'items' }));

            // without the include the items level is never emitted: the
            // denied name is dropped and nothing widens.
            expect(fieldNames(parser.parse({}, { schema: 'user' }).fields)).toEqual(['id']);
        });

        it('should keep a dotted default the related schema\'s hook accepts', () => {
            const parser = new SimpleParser(buildDottedRegistry(() => true));

            expect(fieldNames(parser.parse({}, { schema: 'user' }).fields)).toEqual(['id', 'items.secret']);
        });

        it('should keep a client exclude out of the fallback projection', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'item',
                fields: { allowed: ['id', 'secret'], validate: (name: string) => name !== 'secret' },
            }));
            registry.add(defineSchema<ObjectLiteral>({
                name: 'user',
                fields: { allowed: ['id', 'name', 'secret'], validate: (name: string) => name === 'name' },
                relations: { allowed: ['items'] },
                schemaMapping: { items: 'item' },
            }));

            const scoped = new SimpleFieldsParser(registry);

            let names : string[] = [];

            try {
                names = fieldNames(scoped.parse([['-name'], { items: ['secret'] }], {
                    schema: 'user',
                    relations: new Relations([new Relation('items')]),
                }));
            } catch (e) {
                // refusing the request is fine; resurrecting the exclude is not
                expect(e).toBeDefined();
            }

            expect(names).not.toContain('name');
        });
    });
});
