/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    ITSELF,
    SchemaRegistry,
    Sort,
    Sorts,
    and,
    defineQuery,
    defineSchema,
    eq,
    not,
} from '@rapiq/core';
import type { IFilter, IFilters, KeyValidationVerdict } from '@rapiq/core';
import { URL_SIMPLE_CODEC, createURLCodec } from '../../src';
import { SimpleURLDecoder, SimpleURLEncoder } from '../../src/simple';

function buildRegistry(
    verdict: (name: string) => KeyValidationVerdict = (name) => name !== 'attributes.salary',
) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: {
            allowed: ['id', 'attributes.*'],
            validateMany: (names: string[]) => Object.fromEntries(names.map((name) => [name, verdict(name)])),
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

    it('never encodes a name suffix condition, in either dialect', () => {
        const registry = buildRegistry();
        const restricted = defineQuery({ fields: new Fields([new Field('attributes', undefined, undefined, not(eq(ITSELF, 'salary')))]) });

        for (const encode of [
            () => createURLCodec(registry).encode(restricted),
            () => createURLCodec(registry).encode(restricted, { codec: URL_SIMPLE_CODEC }),
            () => createURLCodec(registry).encode(restricted, { schema: 'user' }),
            () => new SimpleURLEncoder(registry).encodeFields(restricted.fields),
        ]) {
            expect(encode).toThrow(expect.objectContaining({ code: ErrorCode.FEATURE_UNSUPPORTED }));
        }
    });

    it('round-trips a whole-prefix read, decoding the name suffix condition a hook answers', () => {
        const plain = defineQuery({
            fields: new Fields([
                new Field('attributes'),
                new Field('attributes.salary', FieldOperator.EXCLUDE),
            ]),
        });

        const codec = createURLCodec(buildRegistry());
        const decoded = codec.decode(codec.encode(plain, { schema: 'user' })!, { schema: 'user', throwOnFailure: true })!;

        expect(decoded.fields.value.map((item) => [item.name, item.operator, item.nameSuffixCondition])).toEqual([
            ['attributes', undefined, undefined],
            ['attributes.salary', FieldOperator.EXCLUDE, undefined],
        ]);

        const restricting = createURLCodec(buildRegistry((name) => (name === 'attributes.*' ? not(eq(ITSELF, 'salary')) : true)));

        expect(restricting.decode('fields=id,attributes', { schema: 'user', throwOnFailure: true })!.fields.value
            .map((item) => [item.name, item.nameSuffixCondition])).toEqual([['id', undefined], ['attributes', not(eq(ITSELF, 'salary'))]]);

        // the schema-aware encode drops the name suffix condition its own round trip
        // derives: the wire names the read the server accepts.
        expect(restricting.encode(defineQuery({ fields: ['id', 'attributes'] }), { schema: 'user' })).toContain('attributes');
    });
});
