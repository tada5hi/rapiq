/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    SchemaRegistry,
    defineSchema,
    isFilter,
    isFilters,
} from '@rapiq/core';
import type { ICondition } from '@rapiq/core';
import { SimpleParser } from '../../../src';

// A dotted alias next to its own head (`owner.tag` next to `owner`): see the
// `mapping` paragraph of packages/docs/guide/schemas.md.

function buildRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();
    const mapping = { owner: 'items', 'owner.tag': 'realm.name' };

    registry.add(defineSchema({
        name: 'user',
        fields: { mapping },
        filters: { mapping },
        sorts: { mapping },
        relations: { allowed: ['items', 'realm'] },
        schemaMapping: { items: 'item', realm: 'realm' },
    }));
    registry.add(defineSchema({ name: 'item' }));
    registry.add(defineSchema({ name: 'realm' }));

    return registry;
}

function fieldsOf(input: ICondition, output: string[] = []) : string[] {
    if (isFilters(input)) {
        input.value.forEach((child) => fieldsOf(child, output));
    } else if (isFilter(input)) {
        output.push(input.field);
    }

    return output;
}

const options = { schema: 'user', parameters: ['filters' as const, 'fields' as const, 'sorts' as const, 'relations' as const] };

describe('a dotted mapping alias (simple dialect)', () => {
    it.each<[string, string, Record<string, unknown>]>([
        ['owner.tag', 'items.tag', { 'owner.tag': 'x' }],
        ['owner.tag', 'items.tag', { owner: { tag: 'x' } }],
        ['owner.id', 'items.id', { 'owner.id': 'x' }],
    ])('should apply only the head alias to %s (%j)', (key, expected, filters) => {
        const query = new SimpleParser(buildRegistry()).parse({
            relations: ['items', 'realm'],
            filters,
            fields: [key],
            sorts: key,
        }, options);

        expect(fieldsOf(query.filters)).toEqual([expected]);
        expect(query.fields.value.map((field) => field.name)).toEqual([expected]);
        expect(query.sorts.value.map((sort) => sort.name)).toEqual([expected]);
    });
});
