/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, ObjectLiteral, ScopedKey } from '@rapiq/core';
import { resolveKey } from '@rapiq/core';
import type {
    KeyLoadPlanItem,
    KeyValueLoad,
    KeyValueSelection,
    KeyValueSourceOptions,
} from '../../../src';
import { BaseKeyValueResolver, KeyLoadSet, defineKeyValueSource } from '../../../src';

type Context = { paths: string[] };

class RowsResolver extends BaseKeyValueResolver<Context, string, KeyValueLoad> {
    constructor(options: KeyValueSourceOptions) {
        super(defineKeyValueSource(options));
    }

    serves(scope: string, context: Context) : boolean {
        return context.paths.includes(scope);
    }

    filter(key: ScopedKey, condition: ConditionPlan) : string {
        return `${key.scope}:${key.name}:${condition.kind}`;
    }

    protected buildLoads(selections: KeyValueSelection[]) : KeyValueLoad[] {
        return selections.map((selection) => ({
            scope: selection.scope, 
            reference: 'id', 
            selection, 
        }));
    }

    protected referenceOfRow(row: ObjectLiteral) : unknown {
        return row.user_id;
    }
}

describe('src/key-value/resolver', () => {
    const context : Context = { paths: ['', 'user'] };
    const settings = new RowsResolver({ keys: ['locale'] });
    const attributes = new RowsResolver({ prefix: 'attributes' });

    it('claims its names in the scopes it serves', () => {
        expect(settings.has({ scope: 'user', name: 'locale' }, context)).toBe(true);
        expect(settings.has({ scope: 'role', name: 'locale' }, context)).toBe(false);
        expect(settings.has({ scope: '', name: 'email' }, context)).toBe(false);
        expect(attributes.has({ scope: '', name: 'attributes' }, context)).toBe(true);
        expect(attributes.has({ scope: '', name: 'attributes.app.theme' }, context)).toBe(true);
    });

    it('is read through the seam like any resolver', () => {
        const options = { context, isRelationPath: (path: string) => path === 'user' };

        expect(resolveKey([settings, attributes], 'user.attributes.app.theme', options)).toEqual({
            key: { scope: 'user', name: 'attributes.app.theme' },
            resolver: attributes,
        });
        expect(resolveKey([settings, attributes], 'user.email', options).resolver).toBeUndefined();
    });

    it('loads the selections of a record read', () => {
        expect(settings.planLoads({ keys: [], scopes: ['', 'user', 'role'] }, context).map((load) => load.selection)).toEqual([
            { scope: '', names: ['locale'] },
            { scope: 'user', names: ['locale'] },
        ]);
    });

    it('mounts a load onto the records of its scope', () => {
        const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }];

        settings.mount(records, {
            load: {
                scope: '', 
                reference: 'id', 
                selection: { scope: '', names: ['locale'] }, 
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
        const item = (scope: string, names?: string[]) : KeyLoadPlanItem<KeyValueLoad, RowsResolver> => ({
            resolver: attributes,
            load: {
                scope,
                reference: 'id',
                selection: { scope, names },
            },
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
