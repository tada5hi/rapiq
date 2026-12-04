/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    ErrorMessage,
    Relation,
    Relations,
    SchemaRegistry,
    defineSchema,
} from '@rapiq/core';
import type { IFields } from '@rapiq/core';
import { SimpleFieldsParser, SimpleParser } from '../../../src';
import { expectRejected } from '../../data';

function fieldNames(input: IFields) : string[] {
    return input.value.map((field) => field.name);
}

const rejection = (name: string) => ({
    code: ErrorCode.KEY_VALIDATE_REJECTED,
    message: ErrorMessage.keyExcludedLevelEmpty(name),
});

function buildRegistry(throwOnFailure: boolean) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        throwOnFailure,
        fields: {
            allowed: ['id', 'name', 'secret'],
            validate: (name: string) => name !== 'secret',
        },
        relations: { allowed: ['items'] },
        schemaMapping: { items: 'item' },
    }));
    registry.add(defineSchema({
        name: 'item',
        throwOnFailure,
        fields: {
            allowed: ['id', 'name', 'secret'],
            validate: (name: string) => name !== 'secret',
        },
    }));

    return registry;
}

// an empty level reads as "every column" in every backend, so a client input
// that empties a level on its own must not widen it to the denied names.
describe('src/parameter/fields/module.ts (a level the client input empties)', () => {
    describe.each([false, true])('throwOnFailure: %s', (throwOnFailure) => {
        const registry = buildRegistry(throwOnFailure);
        const parser = new SimpleFieldsParser(registry);
        const relations = new Relations([new Relation('items')]);

        it('should fall back to the allow-list expansion minus the excluded and denied names', async () => {
            const options = { schema: 'user', relations };

            expect(fieldNames(parser.parse(['id', '-id'], options))).toEqual(['name', 'items.id', 'items.name']);
            expect(fieldNames(await parser.parseAsync(['id', '-id'], options))).toEqual(['name', 'items.id', 'items.name']);
        });

        it('should fall back for an included relation level', async () => {
            const options = { schema: 'user', relations };
            const input = { items: ['id', '-id'] };

            expect(fieldNames(parser.parse(input, options))).toContain('items.name');
            expect(fieldNames(parser.parse(input, options))).not.toContain('items.secret');
            expect(fieldNames(await parser.parseAsync(input, options))).toContain('items.name');
        });

        it('should fail closed when the client excludes every name of the root', async () => {
            const options = { schema: 'user', relations };
            const input = ['-id', '-name', '-secret'];

            expectRejected(() => parser.parse(input, options), rejection('id'));
            await expect(parser.parseAsync(input, options)).rejects
                .toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });

        it('should fail closed when the client excludes every name of an included relation', async () => {
            const options = { schema: 'user', relations };
            const input = { items: ['-id', '-name', '-secret'] };

            expectRejected(() => parser.parse(input, options), rejection('items.id'));
            await expect(parser.parseAsync(input, options)).rejects
                .toMatchObject({ code: ErrorCode.INPUT_REJECTED });
        });

        it('should keep the empty level of a relation the query does not include', async () => {
            const input = { items: ['-id', '-name', '-secret'] };

            // no include: the items level is never emitted, so nothing widens.
            expect(fieldNames(parser.parse(input, { schema: 'user' }))).toEqual(['id', 'name']);
            expect(fieldNames(await parser.parseAsync(input, { schema: 'user' }))).toEqual(['id', 'name']);

            const query = new SimpleParser(registry).parse({ fields: input }, { schema: 'user' });

            expect(fieldNames(query.fields)).toEqual(['id', 'name']);
        });

        it('should still fail closed for the level once the query includes it', () => {
            expectRejected(
                () => new SimpleParser(registry).parse(
                    { fields: { items: ['-id', '-name', '-secret'] }, relations: ['items'] },
                    { schema: 'user' },
                ),
                rejection('items.id'),
            );
        });

        it('should fail closed through the query parser', () => {
            expectRejected(
                () => new SimpleParser(registry).parse({ fields: ['-id', '-name', '-secret'] }, { schema: 'user' }),
                rejection('id'),
            );
        });
    });

    it('should fall back to the default before the allow-list', () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'email'],
                default: ['id', 'name'],
            },
        });

        expect(fieldNames(new SimpleFieldsParser().parse(['email', '-email'], { schema }))).toEqual(['id', 'name']);
    });

    it('should keep the empty projection of a schema without default or allow-list', () => {
        const schema = defineSchema({ fields: { validate: (name: string) => name !== 'secret' } });

        expect(fieldNames(new SimpleFieldsParser().parse(['-id'], { schema }))).toEqual([]);
    });
});
