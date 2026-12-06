/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IFields, ObjectLiteral } from '@rapiq/core';
import {
    ErrorCode,
    Relation,
    Relations,
    SchemaRegistry,
    defineSchema,
} from '@rapiq/core';
import { SimpleFieldsParser } from '../../../src';
import { expectRejected } from '../../data';

// Every backend reads an emitted empty level (the root, or an included
// relation) as "every column": such a level falls back or fails closed, and
// an emptied level the query does not emit is simply left out.

function names(input: IFields) : string[] {
    return input.value.map((field) => field.name);
}

/** user -> items (item); both allow id, name and secret, and deny secret by hook. */
function buildParser(throwOnFailure = false) : SimpleFieldsParser {
    const registry = new SchemaRegistry();
    const fields = { allowed: ['id', 'name', 'secret'], validate: (name: string) => name !== 'secret' };

    registry.add(defineSchema({
        name: 'user',
        throwOnFailure,
        fields,
        relations: { allowed: ['items'] },
        schemaMapping: { items: 'item' },
    }));
    registry.add(defineSchema({
        name: 'item',
        throwOnFailure,
        fields,
    }));

    return new SimpleFieldsParser(registry);
}

const included = { schema: 'user', relations: new Relations([new Relation('items')]) };
const rejected = { code: ErrorCode.KEY_VALIDATE_REJECTED };

describe('src/parameter/fields/module.ts (an emptied projection level)', () => {
    it('should refill a level the client input empties with its projection minus the excluded and denied names', async () => {
        const parser = buildParser();

        expect(names(parser.parse(['id', '-id'], included))).toEqual(['name', 'items.id', 'items.name']);
        expect(names(await parser.parseAsync({ items: ['id', '-id'] }, included))).toContain('items.name');
    });

    it('should refill from the default before the allow-list', () => {
        const schema = defineSchema({ fields: { allowed: ['id', 'name', 'email'], default: ['id', 'name'] } });

        expect(names(new SimpleFieldsParser().parse(['email', '-email'], { schema }))).toEqual(['id', 'name']);
    });

    it('should keep the empty projection of a schema with nothing to refill from', () => {
        const schema = defineSchema({ fields: { validate: (name: string) => name !== 'secret' } });

        expect(names(new SimpleFieldsParser().parse(['-id'], { schema }))).toEqual([]);
    });

    describe.each([false, true])('throwOnFailure: %s', (throwOnFailure) => {
        it.each([
            ['the root', ['-id', '-name', '-secret']],
            ['an included relation', { items: ['-id', '-name', '-secret'] }],
        ])('should fail closed when the client excludes every name of %s', (_, input) => {
            expectRejected(() => buildParser(throwOnFailure).parse(input, included), rejected);
        });

        it('should fail closed when the hooks empty an included relation level', () => {
            expectRejected(() => buildParser(throwOnFailure).parse(['id', 'items.secret'], included), rejected);
        });

        it('should leave out a level the query does not include when the client excludes every name of it', () => {
            expect(names(buildParser(throwOnFailure).parse({ items: ['-id', '-name', '-secret'] }, { schema: 'user' })))
                .toEqual(['id', 'name']);
        });
    });

    // a descendant name does not project a column of the level it hangs off.
    describe('a level left with only a descendant name', () => {
        function buildNestedParser(throwOnFailure = false) : SimpleFieldsParser {
            const registry = new SchemaRegistry();
            const validate = (name: string) => name !== 'secret';

            registry.add(defineSchema<ObjectLiteral>({
                name: 'user',
                throwOnFailure,
                fields: { allowed: ['id'] },
                relations: { allowed: ['items'] },
                schemaMapping: { items: 'item' },
            }));
            registry.add(defineSchema<ObjectLiteral>({
                name: 'item',
                throwOnFailure,
                fields: {
                    allowed: ['id', 'name', 'secret'],
                    default: ['id', 'name', 'details.name'],
                    validate,
                },
                relations: { allowed: ['details'] },
                schemaMapping: { details: 'detail' },
            }));
            registry.add(defineSchema({
                name: 'detail',
                throwOnFailure,
                fields: { allowed: ['id', 'name'] },
            }));

            return new SimpleFieldsParser(registry);
        }

        it.each([false, true])('should fail closed when the client excludes every direct name (throwOnFailure: %s)', (throwOnFailure) => {
            expectRejected(() => buildNestedParser(throwOnFailure).parse({ items: ['-id', '-name'] }, included), rejected);
        });

        it('should keep a request that leaves a direct name', () => {
            expect(names(buildNestedParser().parse({ items: ['-id'] }, included)))
                .toEqual(['id', 'items.name', 'items.details.name']);
        });
    });

    it.each([false, true])('should refuse an emptied level reached through a multi-hop alias like its canonical spelling (throwOnFailure: %s)', (
        throwOnFailure,
    ) => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema<ObjectLiteral>({
            name: 'user',
            throwOnFailure,
            fields: { allowed: ['id'], mapping: { recent: 'items.details' } },
            relations: { allowed: ['items'] },
            schemaMapping: { items: 'item' },
        }));
        registry.add(defineSchema<ObjectLiteral>({
            name: 'item',
            throwOnFailure,
            fields: { allowed: ['id'] },
            relations: { allowed: ['details'] },
            schemaMapping: { details: 'detail' },
        }));
        registry.add(defineSchema({
            name: 'detail',
            throwOnFailure,
            fields: { allowed: ['id', 'name'], default: ['id'] },
        }));

        const parser = new SimpleFieldsParser(registry);
        const options = { schema: 'user', relations: new Relations([new Relation('items'), new Relation('items.details')]) };

        expectRejected(() => parser.parse({ 'items.details': ['id', '-id'] }, options), rejected);
        expectRejected(() => parser.parse({ recent: ['id', '-id'] }, options), rejected);
    });

    // a key below a wildcard prefix sits on the level of the schema declaring the prefix, not one level below it.
    it.each([
        ['the root', ['attributes.app.secret']],
        ['an included relation', ['attributes.app.theme', 'items.attributes.app.secret']],
    ])('should fail closed when the hooks deny the only wildcard key of %s', (_, input) => {
        const registry = new SchemaRegistry();
        const fields = { allowed: ['attributes.*'], validate: (key: string) => key !== 'attributes.app.secret' };

        registry.add(defineSchema<ObjectLiteral>({
            name: 'user',
            fields,
            relations: { allowed: ['items'] },
            schemaMapping: { items: 'item' },
        }));
        registry.add(defineSchema<ObjectLiteral>({ name: 'item', fields }));

        expectRejected(() => new SimpleFieldsParser(registry).parse(input, included), rejected);
    });

    it('should leave out a level the query does not include when the hooks deny every name of it', () => {
        expect(names(buildParser().parse(['id', 'items.secret'], { schema: 'user' }))).toEqual(['id']);
    });
});
