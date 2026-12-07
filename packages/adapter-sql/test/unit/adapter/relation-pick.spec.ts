/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Field,
    Fields,
    Query,
    SchemaRegistry,
    defineSchema,
} from '@rapiq/core';
import { Adapter, pg } from '../../../src';

function execute(fields: string[], withSchema = true) {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({ name: 'user', relations: { allowed: ['realm'] } }));
    registry.add(defineSchema({ name: 'realm' }));

    const adapter = new Adapter({
        ...pg,
        rootAlias: 'user',
        ...(withSchema ? { schema: 'user', registry } : {}),
    });

    return adapter.execute(new Query({ fields: new Fields(fields.map((name) => new Field(name))) }));
}

describe('src/adapter/module.ts (a field naming a relation, #1075)', () => {
    it('should read the relation whole', () => {
        const fragments = execute(['id', 'realm']);

        expect(fragments.columns).toEqual(['"user"."id"']);
        expect(fragments.relations).toEqual(['realm']);
        expect(fragments.includes).toEqual(['realm']);
    });

    it('should drop the columns of it the fieldset picks besides', () => {
        const fragments = execute(['id', 'realm', 'realm.name']);

        expect(fragments.columns).toEqual(['"user"."id"']);
        expect(fragments.includes).toEqual(['realm']);
    });

    it('should read the field as a column without a schema', () => {
        const fragments = execute(['id', 'realm'], false);

        expect(fragments.columns).toEqual(['"user"."id"', '"user"."realm"']);
        expect(fragments.includes).toEqual([]);
    });

    it('should refuse a fieldset of relations only', () => {
        expect(() => execute(['realm'])).toThrow();
        expect(() => execute(['-name', 'realm'])).not.toThrow();
    });
});
