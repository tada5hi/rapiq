/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Field,
    FieldOperator,
    Fields,
    SchemaRegistry,
    Sort,
    Sorts,
    and,
    defineQuery,
    defineSchema,
    eq,
} from '@rapiq/core';
import type { IFilter, IFilters } from '@rapiq/core';
import { createURLCodec } from '../../src';
import { SimpleURLDecoder, SimpleURLEncoder } from '../../src/simple';

function buildRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: {
            allowed: ['id', 'attributes.*'],
            validateMany: (names) => Object.fromEntries(names.map((name) => [name, name !== 'attributes.salary'])),
        },
        filters: { allowed: ['id', 'attributes.*'] },
        sorts: { allowed: ['id', 'attributes.*'] },
    }));

    return registry;
}

function buildQuery() {
    return defineQuery({
        fields: new Fields([
            new Field('id'),
            new Field('attributes.department'),
            new Field('attributes.app-theme'),
            new Field('attributes.app.mode'),
        ]),
        filters: and(eq('attributes.app.theme', 'dark'), eq('attributes.oidc:sub', 'x')),
        sorts: new Sorts([new Sort('attributes.app.theme', 'DESC')]),
    });
}

function fieldsOf(filters: IFilters) : string[] {
    return (filters.value as IFilter[]).map((leaf) => `${leaf.field}=${String(leaf.value)}`).sort();
}

describe('wildcard keys through the URL codec', () => {
    it('round-trips wildcard keys in the default (expression) codec', () => {
        const codec = createURLCodec(buildRegistry());

        const decoded = codec.decode(codec.encode(buildQuery(), { schema: 'user' })!, { schema: 'user', throwOnFailure: true })!;

        expect(decoded.fields.value.map((field) => field.name).sort()).toEqual([
            'attributes.app-theme',
            'attributes.app.mode',
            'attributes.department',
            'id',
        ]);
        expect(fieldsOf(decoded.filters)).toEqual(['attributes.app.theme=dark', 'attributes.oidc:sub=x']);
        expect(decoded.sorts.value.map((sort) => [sort.name, sort.operator])).toEqual([['attributes.app.theme', 'DESC']]);
    });

    it('round-trips wildcard keys in the simple codec', () => {
        const registry = buildRegistry();
        const encoder = new SimpleURLEncoder(registry);
        const decoder = new SimpleURLDecoder(registry);

        const decoded = decoder.decode(encoder.encode(buildQuery(), { schema: 'user' })!, { schema: 'user', throwOnFailure: true })!;

        expect(decoded.fields.value.map((field) => field.name).sort()).toEqual([
            'attributes.app-theme',
            'attributes.app.mode',
            'attributes.department',
            'id',
        ]);
        expect(fieldsOf(decoded.filters)).toEqual(['attributes.app.theme=dark', 'attributes.oidc:sub=x']);
        expect(decoded.sorts.value.map((sort) => [sort.name, sort.operator])).toEqual([['attributes.app.theme', 'DESC']]);
    });

    it('never encodes a deferred gate, and binds it again on decode', () => {
        const codec = createURLCodec(buildRegistry());

        const gated = defineQuery({
            fields: new Fields([
                new Field('attributes', undefined, undefined, (names) => names),
                new Field('attributes.salary', FieldOperator.EXCLUDE),
            ]),
        });
        const plain = defineQuery({
            fields: new Fields([
                new Field('attributes'),
                new Field('attributes.salary', FieldOperator.EXCLUDE),
            ]),
        });

        const encoded = codec.encode(gated, { schema: 'user' })!;

        expect(encoded).toEqual(codec.encode(plain, { schema: 'user' }));

        const decoded = codec.decode(encoded, { schema: 'user' })!;
        const field = decoded.fields.value.find((item) => item.name === 'attributes')!;

        expect(decoded.fields.value.map((item) => [item.name, item.operator])).toEqual([
            ['attributes', undefined],
            ['attributes.salary', FieldOperator.EXCLUDE],
        ]);
        expect(field.keyGate!(['salary', 'department'])).toEqual(['department']);
    });
});
