/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { eq } from '@rapiq/core';
import type { KeyValueTable } from '../../../src';
import {
    FiltersAdapter,
    KeyValueTableRegistry,
    RelationsAdapter,
    createKeyValueLoaders,
    flatKeyValueMount,
    pg,
} from '../../../src';

const table : KeyValueTable = {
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
    const registry = new KeyValueTableRegistry([table]);

    it('should render the row restriction on the table columns', () => {
        const [loader] = createKeyValueLoaders(registry, [{ table, names: ['clientId'] }], []);
        const scope = createScope('kv');

        loader!.where(scope);

        expect(scope.getQueryAndParameters()).toEqual([
            '"kv"."kind" = $1 and "kv"."name" in ($2)',
            ['internal', 'clientId'],
        ]);
    });

    it('should exclude names only on a whole-table read', () => {
        const [loader] = createKeyValueLoaders(registry, [{
            table,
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
            { table, names: ['clientId'] },
            { table, names: ['tokenUrl'] },
        ];
        const [first, second] = createKeyValueLoaders(registry, selections, ['id']);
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
});
