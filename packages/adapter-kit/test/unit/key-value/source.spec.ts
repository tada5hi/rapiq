/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { eq } from '@rapiq/core';
import { defineKeyValueSource } from '../../../src';
import { encodeKeyValueOperand } from '../../../src/key-value/source';
import { expectFeature } from './utils';

describe('src/key-value/source', () => {
    describe('defineKeyValueSource', () => {
        it('applies the defaults', () => {
            const source = defineKeyValueSource({ keys: ['locale'] });

            expect(source.keyColumn).toEqual('name');
            expect(source.valueColumn).toEqual('value');
            expect(source.filterColumn).toEqual('value');
            expect(source.condition).toBeUndefined();
            expect(source.decode({ value: 'de' })).toEqual('de');
            expect(source.encode('de', 'locale')).toEqual({ value: 'de' });
            expect(source.mount.names).toEqual(['locale']);
        });

        it('keeps the declared columns, condition and codec', () => {
            const condition = eq('kind', 'ui');
            const source = defineKeyValueSource({
                prefix: 'attributes',
                keyColumn: 'key',
                valueColumn: 'val',
                condition,
                decode: (row) => `${row.val}!`,
            });

            expect(source.mount.prefix).toEqual('attributes');
            // the filter column follows a declared value column.
            expect(source.filterColumn).toEqual('val');
            expect(defineKeyValueSource({
                keys: ['a'], 
                valueColumn: 'val', 
                filterColumn: 'hash', 
            }).filterColumn).toEqual('hash');
            expect(source.condition).toBe(condition);
            expect(source.decode({ val: 'x' })).toEqual('x!');
        });

        it('refuses both or neither of keys and prefix', () => {
            expectFeature(() => defineKeyValueSource({}), 'key-value:keys-or-prefix');
            expectFeature(() => defineKeyValueSource({ keys: ['a'], prefix: 'b' }), 'key-value:keys-or-prefix');
        });

        it('refuses a key or a prefix outside the key grammar', () => {
            expectFeature(() => defineKeyValueSource({ keys: ['locale', 'a b'] }), 'key-value:key');
            expectFeature(() => defineKeyValueSource({ prefix: '__proto__' }), 'key-value:prefix');
        });

        it('encodes scalars as strings and refuses anything else', () => {
            expect(encodeKeyValueOperand('x')).toEqual({ value: 'x' });
            expect(encodeKeyValueOperand(5)).toEqual({ value: '5' });
            expect(encodeKeyValueOperand(5n)).toEqual({ value: '5' });
            expect(encodeKeyValueOperand(true)).toEqual({ value: 'true' });
            expect(encodeKeyValueOperand(NaN)).toBeUndefined();
            expect(encodeKeyValueOperand({})).toBeUndefined();
        });
    });
});
