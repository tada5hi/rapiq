/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, ObjectLiteral, SchemaKey } from '@rapiq/core';
import { resolveKey } from '@rapiq/core';
import type {
    KeyLoadPlanItem,
    KeyValueLoad,
    KeyValueSelection,
    KeyValueSourceOptions,
} from '../../../src';
import { BaseKeyValueResolver, KeyLoadSet, defineKeyValueSource } from '../../../src';

type Context = { path: string };

class RowsResolver extends BaseKeyValueResolver<Context, string, KeyValueLoad> {
    constructor(options: KeyValueSourceOptions) {
        super(defineKeyValueSource(options));
    }

    filter(key: SchemaKey, condition: ConditionPlan, context: Context) : string {
        return `${context.path}:${key.schema}.${key.name}:${condition.kind}`;
    }

    protected buildLoad(selection: KeyValueSelection) : KeyValueLoad {
        return { reference: 'id', selection };
    }

    protected referenceOfRow(row: ObjectLiteral) : unknown {
        return row.user_id;
    }
}

describe('src/key-value/resolver', () => {
    const context : Context = { path: '' };
    const settings = new RowsResolver({ keys: ['locale'] });
    const attributes = new RowsResolver({ prefix: 'attributes' });

    it('claims its names on the records of its schema', () => {
        expect(settings.has({ schema: 'user', name: 'locale' })).toBe(true);
        expect(settings.has({ schema: 'user', name: 'email' })).toBe(false);
        expect(attributes.has({ schema: 'user', name: 'attributes' })).toBe(true);
        expect(attributes.has({ schema: 'user', name: 'attributes.app.theme' })).toBe(true);
    });

    it('is read through the seam like any resolver', () => {
        const options = {
            resolvers: { user: [settings, attributes] },
            context: (path: string) => ({ path }),
            isRelationPath: (path: string) => path === 'user',
            schemaOf: (path: string) => (path === 'user' ? 'user' : 'item'),
        };

        expect(resolveKey('user.attributes.app.theme', options)).toEqual({
            path: 'user',
            name: 'attributes.app.theme',
            key: { schema: 'user', name: 'attributes.app.theme' },
            resolver: attributes,
        });
        expect(resolveKey('user.email', options).resolver).toBeUndefined();
    });

    it('loads the selection of the records at a path', () => {
        expect(settings.planLoads({ keys: [], whole: true }, context).map((load) => load.selection)).toEqual([{ names: ['locale'] }]);
        expect(settings.planLoads({ keys: [], whole: false }, context)).toEqual([]);
    });

    it('mounts a load onto its records', () => {
        const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }];

        settings.mount(records, {
            load: {
                reference: 'id',
                selection: { names: ['locale'] },
            },
            rows: [{
                user_id: 1, 
                name: 'locale', 
                value: 'de', 
            }],
            referenceOf: (record: ObjectLiteral) => record.id,
        });

        expect(records).toEqual([{ id: 1, locale: 'de' }, { id: 2, locale: null }]);
    });

    describe('a prefix mounted by a load set', () => {
        const item = (path: string, names?: string[]) : KeyLoadPlanItem<KeyValueLoad, RowsResolver> => ({
            resolver: attributes,
            load: {
                reference: 'id',
                selection: { names },
            },
            path,
        });
        const row = (name: string, value: string) => ({
            user_id: 1,
            name,
            value,
        });

        it('replaces the map of a repeated load', () => {
            const set = new KeyLoadSet({ items: [item('')], appended: [] });
            const records : ObjectLiteral[] = [{ id: 1 }];

            set.merge(records, set.items[0]!, [row('a', 'A')]);
            expect(records[0]!.attributes).toEqual({ a: 'A' });

            set.merge(records, set.items[0]!, []);
            expect(records[0]!.attributes).toEqual({});
        });

        it('adds up the loads of one round reaching a record, and replaces them in the next', async () => {
            // `shared` is the user and the actor of one record.
            const shared : ObjectLiteral = { id: 1 };
            const records : ObjectLiteral[] = [{ user: shared, actor: shared }];
            const set = new KeyLoadSet({ items: [item('user', ['a']), item('actor', ['b'])], appended: [] });

            await set.hydrate(records, async () => [row('a', 'A'), row('b', 'B')]);
            expect(shared.attributes).toEqual({ a: 'A', b: 'B' });

            await set.hydrate(records, async () => [row('b', 'C')]);
            expect(shared.attributes).toEqual({ b: 'C' });
        });
    });
});
