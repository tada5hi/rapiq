/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaRegistry, defineSchema } from '@rapiq/core';
import { ExpressionParser } from '../../src';

function buildRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: {
            allowed: ['id', 'name'],
            validateMany: (names: string[]) => Object.fromEntries(names.map((name) => [name, name !== 'attributes.salary'])),
        },
        relations: {
            allowed: ['items'],
            default: ['realm', 'attributes'],
            keyValue: ['attributes'],
            validate: () => false,
        },
    }));
    registry.add(defineSchema({ name: 'realm', fields: { allowed: ['id'] } }));
    registry.add(defineSchema({ name: 'items', fields: { allowed: ['id'] } }));

    return registry;
}

describe('relations.default', () => {
    it('applies the default without consulting the hook, and binds the key gate', () => {
        const parser = new ExpressionParser(buildRegistry());

        const query = parser.parse({}, { schema: 'user' });

        expect(query.relations.value.map((relation) => relation.name)).toEqual(['realm', 'attributes']);

        const keyValue = query.relations.value.find((relation) => relation.name === 'attributes');

        expect(keyValue!.validateKeys!(['attributes.salary', 'attributes.a'])).toEqual(['attributes.a']);
    });

    it('is replaced by an explicit include', () => {
        const parser = new ExpressionParser(buildRegistry());

        const query = parser.parse({ relations: ['realm'] }, { schema: 'user' });

        // the explicit include passes the hook, which rejects it
        expect(query.relations.value).toEqual([]);
    });
});
