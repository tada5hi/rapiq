/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import { ExpressionParser } from '../../src';

// #1105: the dialect shares the fields parser, so a schema's required
// columns reach its projection the same way.
describe('fields.required', () => {
    it('adds the required columns, hiding one the allow-list leaves out', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema<ObjectLiteral>({
            name: 'user',
            fields: {
                allowed: ['id', 'name', 'clientId'],
                required: ['clientId', 'realmId'],
            },
        }));

        const query = new ExpressionParser(registry).parse({ fields: ['name'] }, { schema: 'user' });

        expect(query.fields.value.map((field) => [field.name, field.internal])).toEqual([
            ['name', false],
            ['clientId', false],
            ['realmId', true],
        ]);
    });
});
