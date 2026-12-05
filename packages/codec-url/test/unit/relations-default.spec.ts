/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaRegistry, defineQuery, defineSchema } from '@rapiq/core';
import type { User } from '../data/type';
import { URL_SIMPLE_CODEC, createURLCodec } from '../../src';

describe('relations.default over the wire', () => {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<User>({
        name: 'user',
        fields: { allowed: ['id', 'name'] },
        filters: { allowed: ['id', 'name'] },
        relations: { allowed: ['items'], default: ['realm'] },
    }));
    registry.add(defineSchema({ name: 'realm', fields: { allowed: ['id'] } }));
    registry.add(defineSchema({ name: 'items', fields: { allowed: ['id'] } }));

    const codec = createURLCodec(registry);

    it('keeps the default off the wire and applies it on decode', async () => {
        const query = defineQuery({ filters: { name: 'John' } });

        for (const options of [{ schema: 'user' }, { schema: 'user', codec: URL_SIMPLE_CODEC }]) {
            const encoded = codec.encode(query, options)!;

            expect(decodeURIComponent(encoded)).not.toContain('include');

            const decoded = codec.decode(encoded, { schema: 'user' })!;

            expect(decoded.relations.value.map((relation) => relation.name)).toEqual(['realm']);

            const encodedAsync = (await codec.encodeAsync(query, options))!;

            expect(decodeURIComponent(encodedAsync)).not.toContain('include');
        }
    });

    it('carries an explicit include, which replaces the default on decode', () => {
        const query = defineQuery({ relations: ['items'] });

        const encoded = codec.encode(query, { schema: 'user' })!;
        const decoded = codec.decode(encoded, { schema: 'user' })!;

        expect(decoded.relations.value.map((relation) => relation.name)).toEqual(['items']);
    });
});
