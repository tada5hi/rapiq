/*
 * Copyright (c) 2021-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IFields,
    ObjectLiteral,
} from '@rapiq/core';
import {
    ErrorCode,
    ErrorMessage,
    FieldsParseError,
    ParseError,
    Relation,
    Relations,
    SchemaRegistry,
    defineFieldsSchema,
    defineSchema,
} from '@rapiq/core';
import { SimpleFieldsParser } from '../../../src';
import { expectRejected, registry  } from '../../data';

class FieldsSimpleInterpreter {
    interpret(input: IFields): string[] {
        return input.value.map((input) => input.name);
    }
}

describe('src/fields/index.ts', () => {
    let parser : SimpleFieldsParser;
    let interpreter : FieldsSimpleInterpreter;

    beforeAll(() => {
        parser = new SimpleFieldsParser(registry);
        interpreter = new FieldsSimpleInterpreter();
    });

    it('should parse fields with name', async () => {
        const schema = defineSchema({
            name: 'user',
            fields: { allowed: ['id', 'name', 'email'] },
        });

        const data = parser.parse([], { schema });

        expect(interpreter.interpret(data)).toEqual([
            'id',
            'name',
            'email',
        ]);
    });

    it('should parse fields with extra field', async () => {
        const schema = defineFieldsSchema({
            allowed: ['id', 'name', 'email'],
            name: 'user',
        });

        const data = parser.parse('+email', { schema });

        expect(interpreter.interpret(data)).toEqual(['email']);
    });

    it('should parse with invalid input (with default)', async () => {
        const schema = defineSchema({ fields: { default: ['id'] } });
        const data = parser.parse('name', { schema });

        expect(interpreter.interpret(data)).toEqual(['id']);
    });

    it('should parse invalid input (with allowed)', async () => {
        const schema = defineSchema({ fields: { allowed: ['id', 'name'] } });

        // fields undefined
        const data = parser.parse(undefined, { schema });

        expect(interpreter.interpret(data)).toEqual(['id', 'name']);
    });

    it('should parse with no schema', async () => {
        // no options
        let data = parser.parse(['id']);

        expect(interpreter.interpret(data)).toEqual(['id']);

        // invalid field names
        data = parser.parse(['"id', 'name!']);
        expect(interpreter.interpret(data)).toEqual([]);
    });

    it('should parse with invalid field pattern, if permitted by allowed', async () => {
        const schema = defineSchema({ fields: { allowed: ['name!'] } });

        const data = parser.parse(['name!'], { schema });

        expect(interpreter.interpret(data)).toEqual(['name!']);
    });

    it('should not parse with empty allowed', async () => {
        const schema = defineSchema<ObjectLiteral>({ fields: { allowed: [] } });

        let data = parser.parse(['id'], { schema });

        expect(interpreter.interpret(data)).toEqual([]);

        data = parser.parse('id', { schema });
        expect(interpreter.interpret(data)).toEqual([]);
    });

    it('should not parse with empty default', async () => {
        const schema = defineSchema<ObjectLiteral>({ fields: { default: [] } });

        const data = parser.parse(['id'], { schema });

        expect(interpreter.interpret(data)).toEqual([]);
    });

    it('should contribute nothing below an all-denied schema, relation defaults included', async () => {
        // `allowed: []` + `default: []` is the whole subtree: an empty
        // projection, so an include hydrates whole rather than being
        // narrowed to a child default it never asked for.
        const lockedRegistry = new SchemaRegistry();

        lockedRegistry.add(defineSchema<ObjectLiteral>({
            name: 'user',
            fields: { allowed: [], default: [] },
            relations: { allowed: ['items'] },
            schemaMapping: { items: 'item' },
        }));
        lockedRegistry.add(defineSchema<ObjectLiteral>({
            name: 'item',
            fields: { default: ['title'] },
        }));

        const lockedParser = new SimpleFieldsParser(lockedRegistry);
        const relations = new Relations([new Relation('items')]);

        expect(interpreter.interpret(lockedParser.parse(undefined, { schema: 'user', relations }))).toEqual([]);
        expect(interpreter.interpret(lockedParser.parse({ items: ['title'] }, { schema: 'user', relations }))).toEqual([]);

        // the client keys are still resolved, nested ones included, so a
        // throwing policy reports them
        expectRejected(
            () => lockedParser.parse(['id'], { schema: 'user', throwOnFailure: true }),
            { code: ErrorCode.KEY_NOT_ALLOWED },
        );
        expectRejected(
            () => lockedParser.parse({ items: ['secret'] }, {
                schema: 'user',
                relations,
                throwOnFailure: true,
            }),
            { code: ErrorCode.KEY_NOT_ALLOWED, message: ErrorMessage.keyNotPermitted('secret') },
        );
    });

    it('should parse invalid input (with allowed & default)', async () => {
        const schema = defineFieldsSchema({
            allowed: ['id', 'name'],
            default: ['id'],
        });

        // fields undefined with default
        let data = parser.parse(undefined, { schema });

        expect(interpreter.interpret(data)).toEqual(['id']);

        // fields as array
        data = parser.parse(['id'], { schema });
        expect(interpreter.interpret(data)).toEqual(['id']);

        // fields as string
        data = parser.parse('id', { schema });
        expect(interpreter.interpret(data)).toEqual(['id']);

        // multiple fields but only one valid field
        data = parser.parse(['id', 'avatar'], { schema });
        expect(interpreter.interpret(data)).toEqual(['id']);

        // field as string and append fields
        data = parser.parse('+id', { schema });
        expect(interpreter.interpret(data)).toEqual(['id']);

        data = parser.parse('avatar,+id', { schema });
        expect(interpreter.interpret(data)).toEqual(['id']);

        // excluding the whole default would empty the level, which reads as
        // every column: the parse fails closed instead.
        expectRejected(() => parser.parse('-id', { schema }), {
            code: ErrorCode.KEY_VALIDATE_REJECTED,
            message: ErrorMessage.keyExcludedLevelEmpty('id'),
        });

        // fields as string and append fields
        data = parser.parse('id,+name', { schema });
        expect(interpreter.interpret(data)).toEqual(['id', 'name']);

        // field not allowed
        data = parser.parse('avatar', { schema });
        expect(interpreter.interpret(data)).toEqual(['id']);

        // field with invalid value
        data = parser.parse({ id: null }, { schema });
        expect(interpreter.interpret(data)).toEqual(['id']);
    });

    it('should parse with single allowed domain', async () => {
        const schema = defineSchema({
            name: 'domain',
            fields: { allowed: ['id'] },
        });

        // if only one domain is given, try to parse request field to single domain.
        const data = parser.parse(['id'], { schema });

        expect(interpreter.interpret(data)).toEqual(['id']);
    });

    it('should parse with multiple allowed domains', async () => {
        const schema = defineSchema({
            name: 'domain',
            fields: { allowed: ['id', 'name'] },
        });

        // if multiple possibilities are available for request field, use allowed
        const data = parser.parse(['id'], { schema });

        expect(interpreter.interpret(data)).toEqual([
            'id',
        ]);
    });

    it('should use default fields if default & allowed', async () => {
        const schema = defineSchema<ObjectLiteral>({
            fields: {
                default: ['name'],
                allowed: ['id'],
            },
        });

        let data = parser.parse(['id'], { schema });

        expect(interpreter.interpret(data)).toEqual(['id']);

        data = parser.parse(['+id'], { schema });
        expect(interpreter.interpret(data)).toEqual(['name', 'id']);

        data = parser.parse([], { schema });
        expect(interpreter.interpret(data)).toEqual(['name']);
    });

    it('should use default fields if default & allowed (multiple domains)', async () => {
        const schema = defineSchema<ObjectLiteral>({
            fields: {
                allowed: ['id', 'name'],
                default: ['id'],
            },
            name: 'domain',
        });

        // if multiple possibilities are available for request field, use default
        const data = parser.parse(['id'], { schema });

        expect(interpreter.interpret(data)).toEqual([
            'id',
        ]);
    });

    it('should parse with defaults', async () => {
        const schema = defineSchema({ fields: { default: ['id', 'name'] } });
        let data = parser.parse([], { schema });

        expect(interpreter.interpret(data)).toEqual(['id', 'name']);

        data = parser.parse(['id'], { schema });
        expect(interpreter.interpret(data)).toEqual(['id']);

        data = parser.parse(['fake'], { schema });
        expect(interpreter.interpret(data)).toEqual(['id', 'name']);
    });

    it('should parse fields with aliasMapping', async () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name'],
                mapping: { alias: 'id' },
            },
        });

        let data = parser.parse('+foo', { schema });

        expect(interpreter.interpret(data)).toEqual([
            'id',
            'name',
        ]);

        data = parser.parse('+alias', { schema });
        expect(interpreter.interpret(data)).toEqual([
            'id',
        ]);
    });

    it('should parse with valid relation', async () => {
        // simple domain match
        const data = parser.parse({
            items: ['id'],
            'items.realm': ['id'],
        }, {
            schema: 'user',
            relations: new Relations([
                new Relation('items'),
                new Relation('items.realm'),
            ]),
        });

        expect(interpreter.interpret(data)).toEqual([
            'id',
            'name',
            'email',
            'age',
            'items.id',
            'items.realm.id',
        ]);
    });

    it('should parse with valid & invalid relation', async () => {
        // only single domain match
        const data = parser.parse({
            realm: ['id'],
            permissions: ['id'],
        }, {
            schema: 'user',
            relations: new Relations([
                new Relation('realm'),
            ]),
        });

        expect(interpreter.interpret(data)).toEqual([
            'id',
            'name',
            'email',
            'age',
            'realm.id',
        ]);
    });

    it.each([
        [['name', { realm: ['id'] }]],
        [[{ realm: ['id'] }, 'name']],
    ])('should merge an array mixing root names and relation groups: %j', (input) => {
        const data = parser.parse(input, {
            schema: 'user',
            relations: new Relations([
                new Relation('realm'),
            ]),
        });

        expect(interpreter.interpret(data)).toEqual([
            'name',
            'realm.id',
        ]);
    });

    it('should throw on invalid input shape', async () => {
        const error = FieldsParseError.inputInvalid();

        expectRejected(() => parser.parse(false, { schema: defineSchema({ throwOnFailure: true }) }), error);
    });

    it('should throw on non allowed relation', async () => {
        const schema = defineFieldsSchema({
            throwOnFailure: true,
            allowed: ['user.foo'],
        });

        const error = FieldsParseError.keyPathNotPermitted('bar');

        expectRejected(() => parser.parse({ bar: ['bar'] }, {
            schema,
            relations: new Relations([
                new Relation('user'),
            ]),
        }), error);
    });

    it('should throw on invalid key (pattern)', async () => {
        const schema = defineSchema({
            name: 'user',
            throwOnFailure: true,
            fields: { allowed: ['id', 'name', 'email'] },
        });

        expect(() => parser.parse(['baz'], { schema })).toThrow(ParseError);
    });

    it('should keep the full path of a dotted mapping target', async () => {
        // the alias expands to a relation field — child (realm) schema
        // semantics apply, exactly like direct dotted input.
        const data = parser.parse(['id', 'realmName'], {
            schema: defineFieldsSchema({
                allowed: ['id', 'name'],
                mapping: { realmName: 'realm.name' },
            }),
        });

        expect(interpreter.interpret(data)).toEqual(['id', 'realm.name']);
    });

    it('should not emit duplicate fields for alias groups', async () => {
        const relations = new Relations([
            new Relation('items'),
            new Relation('items.realm'),
        ]);

        const data = parser.parse({ ir: ['id'] }, {
            schema: defineSchema({
                name: 'user',
                fields: {
                    allowed: ['id', 'name'],
                    mapping: { ir: 'items.realm' },
                },
                schemaMapping: { items: 'item' },
            }),
            relations,
        });

        const names = interpreter.interpret(data);

        expect(new Set(names).size).toEqual(names.length);
        expect(names).toContain('items.realm.id');
    });

    it('should throw on unresolvable relation path', async () => {
        const schema = defineSchema({ throwOnFailure: true });

        // a bound schema without a resolvable child schema rejects the path.
        const error = FieldsParseError.keyPathInvalid('missing');

        expectRejected(() => parser.parse(['missing.bar'], { schema }), error);
        expect(() => parser.parse(['missing.bar'], { schema })).toThrow(ParseError);
    });

    it('should throw on a relation segment that is no relation name', async () => {
        const schema = defineSchema({ throwOnFailure: true });

        expectRejected(() => parser.parse(['!.bar'], { schema }), FieldsParseError.keyInvalid('!'));
    });

    it('should throw on invalid key pattern (open schema)', async () => {
        const schema = defineSchema({ throwOnFailure: true });

        const error = FieldsParseError.keyInvalid('!bar');

        expectRejected(() => parser.parse(['!bar'], { schema }), error);
    });
});
