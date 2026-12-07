/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IFields, ObjectLiteral } from '@rapiq/core';
import {
    Relation,
    Relations,
    SchemaRegistry,
    defineSchema,
} from '@rapiq/core';
import { SimpleFieldsParser } from '../../../src';

// A relation named in a fieldset (`fields: ['id', 'user']`) projects the
// related schema's input-less projection, as if the client had named the
// relation's group: the related schema's policy governs the columns it
// returns (#1075).

function names(input: IFields) : string[] {
    return input.value.map((field) => field.name);
}

type BuildOptions = {
    itemFields?: { allowed?: string[] },
    userFields?: {
        allowed?: string[], 
        default?: string[], 
        validate?: (name: string) => boolean 
    },
    validateRelation?: (name: string) => boolean,
    unregisteredUser?: boolean,
};

/** item -> user; the user schema allows a password it does not project by default. */
function buildParser(options: BuildOptions = {}) : SimpleFieldsParser {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'item',
        ...(options.itemFields ? { fields: options.itemFields } : {}),
        relations: {
            allowed: ['user'],
            ...(options.validateRelation ? { validate: options.validateRelation } : {}),
        },
        schemaMapping: { user: 'user' },
    }));

    if (!options.unregisteredUser) {
        registry.add(defineSchema({
            name: 'user',
            fields: options.userFields ?? { allowed: ['id', 'name', 'password'], default: ['id', 'name'] },
        }));
    }

    return new SimpleFieldsParser(registry);
}

describe('src/parameter/fields/module.ts (a relation named in the fieldset)', () => {
    it('should project the related schema\'s default fields', async () => {
        const parser = buildParser();

        expect(names(parser.parse(['id', 'user'], { schema: 'item' }))).toEqual(['id', 'user.id', 'user.name']);
        expect(names(await parser.parseAsync(['id', 'user'], { schema: 'item' }))).toEqual(['id', 'user.id', 'user.name']);
    });

    it('should project the related schema\'s allow-list when it declares no default', () => {
        const parser = buildParser({ userFields: { allowed: ['id', 'name'] } });

        expect(names(parser.parse(['id', 'user'], { schema: 'item' }))).toEqual(['id', 'user.id', 'user.name']);
    });

    it('should judge the projected fields by the related schema\'s hook', () => {
        const parser = buildParser({ userFields: { allowed: ['id', 'name'], validate: (name) => name !== 'name' } });

        expect(names(parser.parse(['id', 'user'], { schema: 'item' }))).toEqual(['id', 'user.id']);
    });

    it('should judge the relation by the relations hook', () => {
        const parser = buildParser({ validateRelation: (name) => name !== 'user' });

        expect(names(parser.parse(['id', 'user'], { schema: 'item' }))).toEqual(['id']);
    });

    it('should keep the bare pick of a relation whose schema declares no fields policy', () => {
        const parser = buildParser({ userFields: {} });

        expect(names(parser.parse(['id', 'user'], { schema: 'item' }))).toEqual(['id', 'user']);
    });

    it('should keep the bare pick of a relation without a registered schema', () => {
        const parser = buildParser({ unregisteredUser: true });

        expect(names(parser.parse(['id', 'user'], { schema: 'item' }))).toEqual(['id', 'user']);
    });

    it('should merge the pick with the names the client gives the relation', () => {
        const parser = buildParser();

        expect(names(parser.parse(['id', 'user', 'user.password'], { schema: 'item' })))
            .toEqual(['id', 'user.password']);
    });

    it('should leave out a relation the parent\'s expansion lists, unless the request includes it', () => {
        const parser = buildParser({ itemFields: { allowed: ['id', 'user'] } });

        expect(names(parser.parse(undefined, { schema: 'item' }))).toEqual(['id']);
        expect(names(parser.parse(['user.name'], { schema: 'item' }))).toEqual(['id', 'user.name']);
        expect(names(parser.parse(undefined, {
            schema: 'item',
            relations: new Relations([new Relation('user')]),
        }))).toEqual(['id', 'user.id', 'user.name']);
    });

    it('should not expand the exclusion of a relation name', () => {
        const parser = buildParser({ itemFields: { allowed: ['id', 'user'] } });

        expect(names(parser.parse(['-user'], { schema: 'item' }))).toEqual(['id']);
    });
    it('should refuse a pick of a relation the request does not include', () => {
        const parser = buildParser();
        const relations = new Relations([]);

        expect(names(parser.parse(['id', 'user'], { schema: 'item', relations }))).toEqual(['id']);
        expect(() => parser.parse(['id', 'user'], {
            schema: 'item', 
            relations, 
            throwOnFailure: true, 
        }))
            .toThrow();
    });

    it('should not follow the relations the expansions list', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            fields: { allowed: ['id', 'realm'] },
            relations: { allowed: ['realm'] },
            schemaMapping: { realm: 'realm' },
        }));
        registry.add(defineSchema({
            name: 'realm',
            fields: { allowed: ['id', 'users'] },
            relations: { allowed: ['users'] },
            schemaMapping: { users: 'user' },
        }));

        const parser = new SimpleFieldsParser(registry);

        expect(names(parser.parse(undefined, { schema: 'user' }))).toEqual(['id']);
        expect(names(parser.parse(undefined, {
            schema: 'user',
            relations: new Relations([new Relation('realm')]),
        }))).toEqual(['id', 'realm.id']);
    });

    it('should expand a relation the client names below the root', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'item',
            relations: { allowed: ['user'] },
            schemaMapping: { user: 'user' },
        }));
        registry.add(defineSchema({
            name: 'user',
            fields: { allowed: ['id', 'realm'] },
            relations: { allowed: ['realm'] },
            schemaMapping: { realm: 'realm' },
        }));
        registry.add(defineSchema({ name: 'realm', fields: { allowed: ['id', 'secret'], default: ['id'] } }));

        const parser = new SimpleFieldsParser(registry);

        expect(names(parser.parse(['id', 'user.id', 'user.realm'], { schema: 'item' })))
            .toEqual(['id', 'user.id', 'user.realm.id']);
    });
    it('should descend into the relation an alias names, once', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'item',
            fields: { mapping: { actor: 'user', user: 'realm' } },
            relations: { allowed: ['user', 'realm'] },
            schemaMapping: { user: 'user', realm: 'realm' },
        }));
        registry.add(defineSchema({ name: 'user', fields: { allowed: ['id', 'name'] } }));
        registry.add(defineSchema({ name: 'realm', fields: { allowed: ['id', 'secret'] } }));

        const parser = new SimpleFieldsParser(registry);

        expect(names(parser.parse(['id', 'actor'], { schema: 'item' }))).toEqual(['id', 'user.id', 'user.name']);
    });

    it('should take a pick back on an exclusion of the relation', () => {
        const parser = buildParser({ itemFields: { allowed: ['id', 'user'] } });

        expect(names(parser.parse(['id', 'user', '-user'], { schema: 'item' }))).toEqual(['id']);
    });

    it('should fail closed when the expansion projects relations only', () => {
        const parser = buildParser({ itemFields: { allowed: ['user'] } });

        expect(() => parser.parse(undefined, { schema: 'item' })).toThrow();
        expect(() => parser.parse(['user'], { schema: 'item' })).toThrow();
    });
});

// A field is a relation pick only when its schema declares the relation:
// a column whose name a registered schema carries stays a column (#1091).
describe('src/parameter/fields/module.ts (a column named like a registered schema)', () => {
    function buildColumnParser(relations?: { allowed: string[] }) : SimpleFieldsParser {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'scope', fields: { allowed: ['id', 'name'] } }));
        registry.add(defineSchema<ObjectLiteral>({
            name: 'event',
            fields: { allowed: ['id', 'scope', 'name'] },
            ...(relations ? { relations } : {}),
        }));

        return new SimpleFieldsParser(registry);
    }

    it('should keep the column the client names', async () => {
        const parser = buildColumnParser({ allowed: ['references'] });

        expect(names(parser.parse(['id', 'scope', 'name'], { schema: 'event' }))).toEqual(['id', 'scope', 'name']);
        expect(names(await parser.parseAsync(['id', 'scope', 'name'], { schema: 'event' }))).toEqual(['id', 'scope', 'name']);
    });

    it('should keep the column in the default projection', () => {
        const parser = buildColumnParser({ allowed: ['references'] });

        expect(names(parser.parse(undefined, { schema: 'event' }))).toEqual(['id', 'scope', 'name']);
    });

    it('should keep the column when the schema declares no relations', () => {
        const parser = buildColumnParser();

        expect(names(parser.parse(['scope'], { schema: 'event' }))).toEqual(['scope']);
        expect(names(parser.parse(undefined, { schema: 'event' }))).toEqual(['id', 'scope', 'name']);
    });

    it('should keep a bare name for a relation the schema reaches by registry name only', () => {
        // the contract: a relation named in a fieldset is declared, so an
        // undeclared one is no pick, whatever the registry holds.
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'item', fields: { allowed: ['id', 'user'] } }));
        registry.add(defineSchema({ name: 'user', fields: { allowed: ['id', 'name', 'password'], default: ['id', 'name'] } }));

        const parser = new SimpleFieldsParser(registry);

        expect(names(parser.parse(['id', 'user'], { schema: 'item' }))).toEqual(['id', 'user']);
    });
});
