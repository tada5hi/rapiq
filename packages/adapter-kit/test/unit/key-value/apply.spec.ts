/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import { flatKeyValueMount, prefixKeyValueMount } from '../../../src';
import { mountKeyValueRows } from '../../../src/key-value/apply';

const reader : Parameters<typeof mountKeyValueRows>[4] = {
    referenceOf: (record) => record.id,
    referenceOfRow: (row) => row.user_id,
    nameOfRow: (row) => row.name,
    decode: (row) => row.value,
};

describe('src/key-value/apply', () => {
    describe('mountKeyValueRows', () => {
        it('mounts decoded rows and null for a requested name without a row', () => {
            const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }];

            mountKeyValueRows(records, { scope: '', names: ['locale', 'theme'] }, [
                {
                    user_id: 1, 
                    name: 'locale', 
                    value: 'de', 
                },
                {
                    user_id: 1, 
                    name: 'salary', 
                    value: 1, 
                },
            ], flatKeyValueMount(['locale', 'theme']), reader);

            expect(records).toEqual([
                {
                    id: 1, 
                    locale: 'de', 
                    theme: null, 
                },
                {
                    id: 2, 
                    locale: null, 
                    theme: null, 
                },
            ]);
        });

        it('mounts every row but the excluded for a selection without names', () => {
            const records : ObjectLiteral[] = [{ id: 1 }];

            mountKeyValueRows(records, {
                scope: '', 
                names: undefined, 
                excluded: ['salary'], 
            }, [
                {
                    user_id: 1, 
                    name: 'department', 
                    value: 'sales', 
                },
                {
                    user_id: 1, 
                    name: 'salary', 
                    value: 1, 
                },
                {
                    user_id: 1, 
                    name: 7, 
                    value: 'no name', 
                },
            ], prefixKeyValueMount('attributes'), reader);

            expect(records).toEqual([{ id: 1, attributes: { department: 'sales' } }]);
        });

        it('mounts only the exact requested names of a named read', () => {
            // a case-insensitive collation answers `in ('department')`
            // with a `DEPARTMENT` row too.
            const rows = [
                {
                    user_id: 1,
                    name: 'DEPARTMENT',
                    value: 'variant',
                },
                {
                    user_id: 1,
                    name: 'department',
                    value: 'sales',
                },
                {
                    user_id: 2,
                    name: 'LOCALE',
                    value: 'variant',
                },
            ];
            const attributes : ObjectLiteral[] = [{ id: 1 }];
            const settings : ObjectLiteral[] = [{ id: 2 }];

            mountKeyValueRows(attributes, { scope: '', names: ['department'] }, rows, prefixKeyValueMount('attributes'), reader);
            mountKeyValueRows(settings, { scope: '', names: ['locale'] }, rows, flatKeyValueMount(['locale']), reader);

            expect(attributes).toEqual([{ id: 1, attributes: { department: 'sales' } }]);
            expect(settings).toEqual([{ id: 2, locale: null }]);
        });

        it('mounts a case variant under its own name for a whole-prefix read, and subtracts only the exact excluded names', () => {
            const records : ObjectLiteral[] = [{ id: 1 }];

            mountKeyValueRows(records, {
                scope: '',
                names: undefined,
                excluded: ['salary'],
            }, [
                {
                    user_id: 1,
                    name: 'DEPARTMENT',
                    value: 'variant',
                },
                {
                    user_id: 1,
                    name: 'SALARY',
                    value: 2,
                },
                {
                    user_id: 1,
                    name: 'salary',
                    value: 1,
                },
            ], prefixKeyValueMount('attributes'), reader);

            expect(records).toEqual([{ id: 1, attributes: { DEPARTMENT: 'variant', SALARY: 2 } }]);
        });

        it('mounts an empty map for a record without rows', () => {
            const records : ObjectLiteral[] = [{ id: 1 }];

            mountKeyValueRows(records, { scope: '', names: ['a'] }, [], prefixKeyValueMount('attributes'), reader);

            expect(records).toEqual([{ id: 1, attributes: {} }]);
        });

        it('matches references across number, bigint, string and binary keys', () => {
            const records : ObjectLiteral[] = [{ id: 1 }, { id: '2' }, { id: new Uint8Array([1, 171]) }];

            mountKeyValueRows(records, { scope: '', names: ['locale'] }, [
                {
                    user_id: '1', 
                    name: 'locale', 
                    value: 'de', 
                },
                {
                    user_id: 2n, 
                    name: 'locale', 
                    value: 'en', 
                },
                {
                    user_id: new Uint8Array([1, 171]), 
                    name: 'locale', 
                    value: 'fr', 
                },
            ], flatKeyValueMount(['locale']), reader);

            expect(records.map((record) => record.locale)).toEqual(['de', 'en', 'fr']);
        });

        it('matches a row to a record of an equal date reference, never to its string form', () => {
            const records : ObjectLiteral[] = [{ id: new Date(0) }, { id: new Date(1) }];

            mountKeyValueRows(records, { scope: '', names: ['locale'] }, [
                {
                    user_id: new Date(0),
                    name: 'locale',
                    value: 'de',
                },
                {
                    user_id: new Date(1).toISOString(),
                    name: 'locale',
                    value: 'en',
                },
            ], flatKeyValueMount(['locale']), reader);

            expect(records.map((record) => record.locale)).toEqual(['de', null]);
        });

        it('matches no row to a null or undefined reference', () => {
            const records : ObjectLiteral[] = [{ id: null }, { id: undefined }, { id: 1 }];

            mountKeyValueRows(records, { scope: '', names: ['locale'] }, [
                {
                    user_id: null,
                    name: 'locale',
                    value: 'orphan',
                },
                {
                    user_id: undefined,
                    name: 'locale',
                    value: 'orphan',
                },
            ], flatKeyValueMount(['locale']), reader);

            expect(records.map((record) => record.locale)).toEqual([null, null, null]);
        });
    });
});
