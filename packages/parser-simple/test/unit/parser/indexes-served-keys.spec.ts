/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IndexedMode, ObjectLiteral } from '@rapiq/core';
import {
    ErrorCode,
    SchemaError,
    SchemaRegistry,
    defineSchema,
    isFilter,
} from '@rapiq/core';
import { SimpleParser } from '../../../src';
import { expectRejected } from '../../data';

// A key a key resolver serves from a side table (`locale`), or every key
// below a served prefix (`attributes.*`), may lead an index entry of its
// own: the side table's index backs it (#1085).

function buildParser(mode: IndexedMode | true = true, indexes: string[][] = [['realm_id'], ['locale'], ['attributes.*']]) {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'user',
        indexes,
        filters: {
            allowed: ['realm_id', 'name', 'locale', 'attributes.*'],
            indexed: mode,
        },
        relations: { allowed: ['owner'] },
        schemaMapping: { owner: 'user' },
    }));
    registry.add(defineSchema<ObjectLiteral>({
        name: 'item',
        filters: { indexed: true },
        indexes: [['id']],
        relations: { allowed: ['owner'] },
        schemaMapping: { owner: 'user' },
    }));

    return new SimpleParser(registry);
}

function fieldsOf(parser: SimpleParser, filters: ObjectLiteral, schema = 'user') : string[] {
    const query = parser.parse({ filters }, { schema, throwOnFailure: true });

    return query.filters.flatten().value.flatMap((filter) => (isFilter(filter) ? [filter.field] : []));
}

describe('src/parameter/filters (an index entry naming a served key)', () => {
    it('should anchor a filter on a served key by its entry', () => {
        const parser = buildParser();

        expect(fieldsOf(parser, { locale: 'fr' })).toEqual(['locale']);
        expect(fieldsOf(parser, { 'attributes.department': 'sales' })).toEqual(['attributes.department']);
        expect(fieldsOf(parser, { 'attributes.app.theme': 'dark' })).toEqual(['attributes.app.theme']);
    });

    it('should cover one key below a served prefix at a time', () => {
        const parser = buildParser('cover');

        expect(fieldsOf(parser, { 'attributes.department': 'sales' })).toEqual(['attributes.department']);
        expectRejected(
            () => fieldsOf(parser, { 'attributes.department': 'sales', 'attributes.team': 'a' }),
            { code: ErrorCode.KEY_COMBINATION_NOT_INDEXED },
        );
    });

    it('should anchor a key below a served prefix of a relation', () => {
        const parser = buildParser();

        expect(fieldsOf(parser, { 'owner.attributes.department': 'sales' }, 'item'))
            .toEqual(['owner.attributes.department']);
    });

    it('should anchor and cover a deeper key below a served prefix of a relation', () => {
        expect(fieldsOf(buildParser(), { 'owner.attributes.app.theme': 'dark' }, 'item'))
            .toEqual(['owner.attributes.app.theme']);

        const registry = new SchemaRegistry();

        registry.add(defineSchema<ObjectLiteral>({
            name: 'user',
            indexes: [['attributes.*']],
            filters: { allowed: ['attributes.*'], indexed: 'cover' },
        }));
        registry.add(defineSchema<ObjectLiteral>({
            name: 'item',
            indexes: [['id']],
            filters: { indexed: 'cover' },
            relations: { allowed: ['owner'] },
            schemaMapping: { owner: 'user' },
        }));

        const parser = new SimpleParser(registry);

        expect(fieldsOf(parser, { 'owner.attributes.app.theme': 'dark' }, 'item'))
            .toEqual(['owner.attributes.app.theme']);
    });

    it('should refuse a served key without an entry', () => {
        const parser = buildParser(true, [['realm_id']]);

        expectRejected(
            () => fieldsOf(parser, { locale: 'fr' }),
            { code: ErrorCode.KEY_COMBINATION_NOT_INDEXED },
        );
        expectRejected(
            () => fieldsOf(parser, { 'attributes.department': 'sales' }),
            { code: ErrorCode.KEY_COMBINATION_NOT_INDEXED },
        );
    });

    it('should refuse a wildcard entry next to another key or in a malformed spelling', () => {
        expect(() => defineSchema({ indexes: [['attributes.*', 'realm_id']] as any })).toThrow(SchemaError);
        expect(() => defineSchema({ indexes: [['attributes.**']] as any })).toThrow(SchemaError);
        expect(() => defineSchema({
            indexes: [['owner.*']] as any,
            relations: { allowed: ['owner'] },
        })).toThrow(SchemaError);
    });
});
