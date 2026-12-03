/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '@rapiq/core';
import type { KeyValueRowReader, KeyValueTable } from '../../../src';
import { KeyValueTables, flat } from '../../../src';

function build(mount = flat(['clientId']), table = 't'): KeyValueTable {
    return {
        table,
        mount,
        decode: (row) => row.value,
        encode: (operand) => ({ value: String(operand) }),
        foreignKey: 'client_id',
    };
}

describe('src/adapter/key-value-table', () => {
    describe('flat', () => {
        it('serves exactly the declared names', () => {
            const mount = flat(['clientId']);

            expect(mount.resolve('clientId')).toBe('clientId');
            expect(mount.resolve('other')).toBeUndefined();
            expect(mount.names).toEqual(['clientId']);

            const entity: Record<string, unknown> = {};

            mount.apply(entity, { clientId: 'a' });
            expect(entity).toEqual({ clientId: 'a' });
        });
    });

    describe('KeyValueTables', () => {
        it('resolves undotted keys only', () => {
            const t1 = build();
            const tables = new KeyValueTables([t1]);

            expect(tables.size).toBe(1);
            expect(tables.resolve('clientId')).toEqual({
                table: t1, 
                key: 'clientId', 
                name: 'clientId', 
            });
            expect(tables.resolve('realm.clientId')).toBeUndefined();
            expect(tables.resolve('id')).toBeUndefined();
        });

        it('refuses intersecting names', () => {
            expect(() => new KeyValueTables([build(flat(['a', 'b'])), build(flat(['b']))]))
                .toThrow(AdapterError);
        });

        it('refuses a key two custom mounts answer', () => {
            const custom = () => ({ resolve: (k: string) => (k === 'x' ? k : undefined), apply: () => {} });
            const tables = new KeyValueTables([build(custom()), build(custom())]);

            expect(() => tables.resolve('x')).toThrow(AdapterError);
        });

        it('asserts no overlap', () => {
            const tables = new KeyValueTables([build()]);

            expect(() => tables.assertNoOverlap(['id', 'clientId'])).toThrow(AdapterError);
            expect(() => tables.assertNoOverlap(['id'])).not.toThrow();
        });

        it('selects names', () => {
            const t1 = build(flat(['clientId', 'clientSecret']));
            const tables = new KeyValueTables([t1]);

            expect(tables.select([])).toEqual([{ table: t1, names: ['clientId', 'clientSecret'] }]);
            expect(tables.select([{ name: 'clientSecret', operator: '-' }]))
                .toEqual([{ table: t1, names: ['clientId'] }]);
            expect(tables.select([{ name: 'id' }, { name: 'clientId' }]))
                .toEqual([{ table: t1, names: ['clientId'] }]);
            expect(tables.select([{ name: 'id' }])).toEqual([]);
        });

        it('selects all rows when the mount has no names', () => {
            const t1 = build({ resolve: (k) => k, apply: () => {} });

            expect(new KeyValueTables([t1]).select([])).toEqual([{ table: t1, names: undefined }]);
        });

        it('selects stored names for includes and excludes', () => {
            const mount = {
                names: ['client_id', 'token_url'],
                resolve: (k: string) => ({ clientId: 'client_id', tokenUrl: 'token_url' } as Record<string, string>)[k],
                apply: () => {},
            };
            const t1 = build(mount);
            const tables = new KeyValueTables([t1]);

            expect(tables.select([{ name: 'clientId' }])).toEqual([{ table: t1, names: ['client_id'] }]);
            expect(tables.select([{ name: 'tokenUrl', operator: '-' }]))
                .toEqual([{ table: t1, names: ['client_id'] }]);
        });

        it('selects nothing when every served name is excluded', () => {
            const t1 = build(flat(['clientId']));

            expect(new KeyValueTables([t1]).select([{ name: 'clientId', operator: '-' }])).toEqual([]);
        });

        it('mounts every row without names, as own properties', () => {
            let captured : Record<string, unknown> | undefined;
            const t1 = build({
                resolve: (k) => k,
                apply: (_entity, values) => {
                    captured = values;
                },
            });
            const tables = new KeyValueTables([t1]);
            const rows = [
                {
                    fk: 1, 
                    name: 'clientId', 
                    value: 'a', 
                },
                {
                    fk: 1, 
                    name: '__proto__', 
                    value: 'x', 
                },
            ];

            tables.mount([{ id: 1 }], { table: t1, names: undefined }, rows, {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            });

            expect(captured).toBeDefined();
            expect(Object.getPrototypeOf(captured)).toBeNull();
            expect(Object.keys(captured!)).toEqual(['clientId', '__proto__']);
            expect(Object.getOwnPropertyDescriptor(captured, '__proto__')?.value).toBe('x');
        });

        it('skips a row whose name is outside the selection', () => {
            const t1 = build(flat(['clientId', 'tokenUrl']));
            const tables = new KeyValueTables([t1]);
            const records: Record<string, unknown>[] = [{ id: 1 }];

            tables.mount(records, { table: t1, names: ['clientId'] }, [
                {
                    fk: 1, 
                    name: 'clientId', 
                    value: 'a', 
                },
                {
                    fk: 1, 
                    name: 'tokenUrl', 
                    value: 'b', 
                },
            ], {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            });

            expect(records[0]).toEqual({ id: 1, clientId: 'a' });
        });

        it('matches parent ids across number, bigint and string keys', () => {
            const t1 = build(flat(['clientId']));
            const tables = new KeyValueTables([t1]);
            const records: Record<string, unknown>[] = [{ id: 1 }, { id: 2n }];

            tables.mount(records, { table: t1, names: ['clientId'] }, [
                {
                    fk: '1',
                    name: 'clientId',
                    value: 'a',
                },
                {
                    fk: '2',
                    name: 'clientId',
                    value: 'b',
                },
            ], {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            });

            expect(records[0]).toEqual({ id: 1, clientId: 'a' });
            expect(records[1]).toEqual({ id: 2n, clientId: 'b' });
        });

        it('mounts decoded rows and null for the missing', () => {
            const t1 = build(flat(['clientId', 'tokenUrl']));
            const tables = new KeyValueTables([t1]);
            const records: Record<string, unknown>[] = [{ id: 1 }, { id: 2 }];
            const rows = [{
                fk: 1, 
                name: 'clientId', 
                value: 'abc', 
            }];
            const read: KeyValueRowReader = {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            };

            tables.mount(records, { table: t1, names: ['clientId', 'tokenUrl'] }, rows, read);

            expect(records[0]).toEqual({
                id: 1, 
                clientId: 'abc', 
                tokenUrl: null, 
            });
            expect(records[1]).toEqual({
                id: 2, 
                clientId: null, 
                tokenUrl: null, 
            });
        });
    });
});
