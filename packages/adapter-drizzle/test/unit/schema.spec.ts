/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    and,
    defineSchema,
    elemMatch,
    eq,
} from '@rapiq/core';
import { SchemaTableMismatchError, assertSchemaMatchesTable } from '../../src';
import { datamodel } from '../data/datamodel';

function keysOf(fn: () => unknown) : string[] {
    try {
        fn();
    } catch (error) {
        expect(error).toBeInstanceOf(SchemaTableMismatchError);
        expect((error as SchemaTableMismatchError).code).toEqual(ErrorCode.SCHEMA_ENTITY_MISMATCH);

        return [...(error as SchemaTableMismatchError).keys].sort();
    }

    return [];
}

describe('src/schema/assert.ts', () => {
    it('should accept a schema whose keys exist on the table', () => {
        const schema = defineSchema<any>({
            name: 'user',
            fields: { default: ['id'], allowed: ['email'] },
            filters: { allowed: ['first_name', 'realm.name'] },
            sorts: { allowed: ['age'] },
            relations: { allowed: ['realm', 'items.realm'] },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'users')).not.toThrow();
    });

    it('should collect every offending key', () => {
        const schema = defineSchema<any>({
            name: 'user',
            fields: { default: ['identifier'] },
            filters: { allowed: ['firstName', 'address'] },
            sorts: { allowed: ['renamed.name'] },
            relations: { allowed: ['profile'] },
        });

        expect(keysOf(() => assertSchemaMatchesTable(schema, datamodel, 'users'))).toEqual([
            'firstName',
            'identifier',
            'profile',
            'renamed.name',
        ]);
    });

    it('should validate relations default entries like the allow-list', () => {
        const valid = defineSchema<any>({
            name: 'user',
            relations: { allowed: ['realm'], default: ['items'] },
        });

        expect(() => assertSchemaMatchesTable(valid, datamodel, 'users')).not.toThrow();

        const invalid = defineSchema<any>({
            name: 'user',
            relations: { allowed: ['realm'], default: ['email', 'profile'] },
        });

        expect(keysOf(() => assertSchemaMatchesTable(invalid, datamodel, 'users'))).toEqual(['email', 'profile']);
    });

    it('should report a key-value relation declaration, even one the table declares', () => {
        // drizzle has no key-value relation support: served as an ordinary
        // relation, its keys would read as columns of the side table.
        const schema = defineSchema<any>({
            name: 'user',
            relations: { allowed: ['realm', 'items'], keyValue: ['items'] },
        });

        expect(keysOf(() => assertSchemaMatchesTable(schema, datamodel, 'users'))).toEqual(['items']);
    });

    it('should accept a bare relation as a filter key (an array operator target)', () => {
        const schema = defineSchema<any>({
            name: 'user',
            filters: {
                allowed: ['items', 'age'],
                default: elemMatch('items', eq('title', 'book')),
            },
            relations: { allowed: ['items'] },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'users')).not.toThrow();
    });

    it('should report a filters arrays entry that is a relation or no column', () => {
        const schema = defineSchema<any>({
            name: 'user',
            filters: { allowed: ['age'], arrays: ['items', 'ghost', 'address'] },
        });

        expect(keysOf(() => assertSchemaMatchesTable(schema, datamodel, 'users'))).toEqual([
            'user.filters.arrays:ghost',
            'user.filters.arrays:items',
        ]);
    });

    it('should validate a filters default condition tree', () => {
        const schema = defineSchema<any>({
            name: 'user',
            filters: {
                allowed: ['age'],
                default: and(eq('age', 18), eq('missing', 1)),
            },
        });

        expect(keysOf(() => assertSchemaMatchesTable(schema, datamodel, 'users'))).toEqual(['missing']);
    });

    it('should fail typed for a table outside the datamodel', () => {
        const schema = defineSchema<any>({ name: 'user' });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'accounts')).toThrowError(
            expect.objectContaining({ code: ErrorCode.SCHEMA_UNRESOLVABLE }),
        );
    });
});
