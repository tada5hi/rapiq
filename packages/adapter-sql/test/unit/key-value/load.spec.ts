/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { KeyValueSourceRegistry, eq, flatKeyValueMount } from '@rapiq/core';
import type { SqlKeyValueSource } from '../../../src';
import {
    FiltersAdapter,
    RelationsAdapter,
    createKeyValueLoaders,
    pg,
} from '../../../src';

const table : SqlKeyValueSource = {
    table: 'user_attributes',
    foreignKey: 'user_id',
    condition: eq('kind', 'internal'),
    mount: flatKeyValueMount(['clientId', 'tokenUrl']),
    decode: (row) => row.value,
    encode: (v) => ({ value: String(v) }),
};

function createScope(alias?: string) {
    return new FiltersAdapter(new RelationsAdapter({ join: () => true }), { ...pg }).createKeyValueTableAdapter(table, alias);
}

describe('src/adapter/key-value/load/module.ts', () => {
    const registry = new KeyValueSourceRegistry([table]);

    it('should render the row restriction on the table columns', () => {
        const [loader] = createKeyValueLoaders(registry, [{
            source: table, 
            scope: '', 
            names: ['clientId'], 
        }], []);
        const scope = createScope('kv');

        loader!.where(scope);

        expect(scope.getQueryAndParameters()).toEqual([
            '"kv"."kind" = $1 and "kv"."name" in ($2)',
            ['internal', 'clientId'],
        ]);
    });

    it('should exclude names only on a whole-table read', () => {
        const [loader] = createKeyValueLoaders(registry, [{
            source: table,
            scope: '',
            names: undefined,
            excluded: ['tokenUrl'],
        }], []);
        const scope = createScope();

        loader!.where(scope);

        expect(scope.getQueryAndParameters()).toEqual([
            '"kind" = $1 and "name" not in ($2)',
            ['internal', 'tokenUrl'],
        ]);
    });

    it('should collect distinct parent ids and keep them after the strip', async () => {
        const selections = [
            {
                source: table, 
                scope: '', 
                names: ['clientId'], 
            },
            {
                source: table, 
                scope: '', 
                names: ['tokenUrl'], 
            },
        ];
        const [first, second] = createKeyValueLoaders(registry, selections, [{ scope: '', key: 'id' }]);
        const records : Record<string, unknown>[] = [{ id: 1 }, { id: 1 }, { id: null }, { id: 2 }];

        expect(first!.parentIds(records)).toEqual([1, 2]);

        await first!.merge(records, [{
            user_id: 1,
            name: 'clientId',
            value: 'a',
        }]);

        // the appended parent key stays until the last loader merged.
        expect(records[0]).toEqual({ id: 1, clientId: 'a' });

        await second!.merge(records, [{
            user_id: 2,
            name: 'tokenUrl',
            value: 'b',
        }]);

        expect(records[0]).toEqual({ clientId: 'a', tokenUrl: null });
        expect(records[3]).toEqual({ clientId: null, tokenUrl: 'b' });
        expect(first!.parentIds(records)).toEqual([1, 2]);
    });

    it('reads the parent ids of a scope from the root records and mounts there', async () => {
        const nested : SqlKeyValueSource = {
            ...table, 
            paths: ['user'], 
            condition: undefined, 
        };
        const [loader] = createKeyValueLoaders(new KeyValueSourceRegistry([nested]), [{
            source: nested,
            scope: 'user',
            names: ['clientId'],
        }], [{ scope: 'user', key: 'id' }]);
        const records : Record<string, any>[] = [
            { id: 1, user: { id: 7 } },
            { id: 2, user: null },
            { id: 3, user: { id: 7 } },
        ];

        expect(loader!.parentIds(records)).toEqual([7]);

        await loader!.merge(records, [{
            user_id: 7, 
            name: 'clientId', 
            value: 'a', 
        }]);

        // only the scope's appended key is stripped, never the root's.
        expect(records).toEqual([
            { id: 1, user: { clientId: 'a' } },
            { id: 2, user: null },
            { id: 3, user: { clientId: 'a' } },
        ]);
        expect(loader!.parentIds(records)).toEqual([7]);
    });
});
