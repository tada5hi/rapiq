/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { createURLCodec } from '@rapiq/codec-url';
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import { applyQuery } from '../../src';

type Row = {
    id: number,
    user: {
        id: number,
        name: string,
        password: string
    },
};

/**
 * #1075: a relation named whole in the fieldset returns the related
 * schema's projection, never the whole record: `password` is allowed but
 * no default of the user schema.
 */
describe('a relation picked whole in the fieldset (#1075)', () => {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'item',
        fields: { allowed: ['id', 'user'] },
        relations: { allowed: ['user'] },
        schemaMapping: { user: 'user' },
    }));
    registry.add(defineSchema({
        name: 'user',
        fields: { allowed: ['id', 'name', 'password'], default: ['id', 'name'] },
    }));

    const codec = createURLCodec(registry);
    const rows : Row[] = [{
        id: 1,
        user: {
            id: 7,
            name: 'admin',
            password: 'secret',
        },
    }];

    it.each([
        'fields=id,user',
        'fields=user.name',
        'include=user',
    ])('should project the user schema\'s fields only for "%s"', (search) => {
        const query = codec.decode(search, { schema: 'item' })!;
        const [record] = applyQuery(query, rows).data;

        expect(record?.user).toBeDefined();
        expect(record?.user).not.toHaveProperty('password');
    });

    it('should leave out a relation the allow-list expansion lists', () => {
        const query = codec.decode('', { schema: 'item' })!;

        expect(applyQuery(query, rows).data).toEqual([{ id: 1 }]);
    });
});
