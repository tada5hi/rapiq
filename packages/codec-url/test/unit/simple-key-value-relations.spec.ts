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
    Relation,
    Relations,
    SchemaRegistry,
    defineQuery,
    defineSchema,
} from '@rapiq/core';
import { SimpleURLDecoder, SimpleURLEncoder } from '../../src/simple';

function buildRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: { allowed: ['id', 'name'] },
        relations: {
            allowed: ['attributes'],
            keyValue: ['attributes'],
        },
    }));

    return registry;
}

describe('simple codec key-value relations', () => {
    it('round-trips a dotted key of a key-value relation', () => {
        const registry = buildRegistry();
        const encoder = new SimpleURLEncoder(registry);
        const decoder = new SimpleURLDecoder(registry);

        const query = defineQuery({
            fields: new Fields([
                new Field('id'),
                new Field('attributes.department'),
                new Field('attributes.app.theme'),
            ]),
            relations: new Relations([new Relation('attributes')]),
        });

        const encoded = encoder.encode(query, { schema: 'user' });

        expect(decodeURIComponent(encoded!)).toContain('fields[attributes.app]=theme');

        const decoded = decoder.decode(encoded!, { schema: 'user' });

        expect(decoded!.fields.value.map((field) => field.name).sort()).toEqual([
            'attributes.app.theme',
            'attributes.department',
            'id',
        ]);
        expect(decoded!.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
    });

    it('round-trips the operators of dotted keys of a key-value relation', () => {
        const registry = buildRegistry();
        const encoder = new SimpleURLEncoder(registry);
        const decoder = new SimpleURLDecoder(registry);

        const query = defineQuery({
            fields: new Fields([
                new Field('attributes.app.theme', FieldOperator.EXCLUDE),
                new Field('attributes.app.mode', FieldOperator.INCLUDE),
            ]),
            relations: new Relations([new Relation('attributes')]),
        });

        const encoded = encoder.encode(query, { schema: 'user' });

        expect(decodeURIComponent(encoded!)).toContain('fields[attributes.app]=-theme,+mode');

        const decoded = decoder.decode(encoded!, { schema: 'user', throwOnFailure: true });

        expect(decoded!.fields.value
            .filter((field) => field.name.startsWith('attributes.'))
            .map((field) => [field.name, field.operator])
            .sort()).toEqual([
            ['attributes.app.mode', FieldOperator.INCLUDE],
            ['attributes.app.theme', FieldOperator.EXCLUDE],
        ]);
        expect(decoded!.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
    });

    it('never encodes the deferred key gate of a relation', () => {
        const registry = buildRegistry();
        const encoder = new SimpleURLEncoder(registry);
        const decoder = new SimpleURLDecoder(registry);

        const gated = defineQuery({ relations: new Relations([new Relation('attributes', (keys) => keys.slice(0, 1))]) });
        const plain = defineQuery({ relations: new Relations([new Relation('attributes')]) });

        const encoded = encoder.encode(gated, { schema: 'user' });

        expect(encoded).toEqual(encoder.encode(plain, { schema: 'user' }));

        const decoded = decoder.decode(encoded!, { schema: 'user' });

        expect(decoded!.relations.value.map((relation) => relation.name)).toEqual(['attributes']);
        // the decoding schema declares no fields hook: no gate is bound.
        expect(decoded!.relations.value[0]!.validateKeys).toBeUndefined();
    });
});
