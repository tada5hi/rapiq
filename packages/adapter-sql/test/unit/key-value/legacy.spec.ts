/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueGate, ObjectLiteral } from '@rapiq/core';
import { ITSELF, startsWith } from '@rapiq/core';
import { attachKeyValueGate, narrowKeyValueSelection } from '../../../src/adapter/key-value/legacy';

describe('src/adapter/key-value/legacy', () => {
    describe('attachKeyValueGate', () => {
        const all : KeyValueGate = (names) => names;
        const none : KeyValueGate = () => [];

        it('attaches the checks of the whole reads of the prefix in the scope', async () => {
            const selection = attachKeyValueGate({ scope: '', names: undefined }, 'attributes', [
                {
                    scope: '', 
                    name: 'attributes', 
                    keyValueGate: all, 
                },
                {
                    scope: '', 
                    name: 'attributes', 
                    keyValueGate: none, 
                },
                {
                    scope: 'user', 
                    name: 'attributes', 
                    keyValueGate: none, 
                },
            ]);

            // composed: a key passes only when both checks keep it.
            expect(await selection.keyValueGate!(['a'])).toEqual([]);
        });

        it('leaves a selection with names, of a flat mount, or without a check unchanged', () => {
            const named = { scope: '', names: ['a'] };
            const whole = { scope: '', names: undefined };

            expect(attachKeyValueGate(named, 'attributes', [{
                scope: '', 
                name: 'attributes', 
                keyValueGate: all, 
            }])).toBe(named);
            expect(attachKeyValueGate(whole, undefined, [{
                scope: '', 
                name: 'locale', 
                keyValueGate: all, 
            }])).toBe(whole);
            expect(attachKeyValueGate(whole, 'attributes', [{ scope: '', name: 'attributes' }])).toBe(whole);
        });
    });

    describe('narrowKeyValueSelection', () => {
        const rows : ObjectLiteral[] = [{ name: 'locale' }, { name: 'salary' }, { name: 'theme' }];
        const nameOf = (row: ObjectLiteral) => row.name;

        it('leaves a selection without a check, or with names, unchanged', () => {
            const selection = { scope: '', names: ['locale'] };
            const restricted = {
                scope: '',
                names: undefined,
                nameSuffixCondition: startsWith(ITSELF, 'a'),
            };

            expect(narrowKeyValueSelection(selection, rows, nameOf)).toBe(selection);
            expect(narrowKeyValueSelection(restricted, rows, nameOf)).toBe(restricted);
        });

        it('narrows a whole read to the loaded names the check keeps, synchronously', () => {
            expect(narrowKeyValueSelection({
                scope: '',
                names: undefined,
                excluded: ['theme'],
                keyValueGate: (names) => [...names.filter((name) => name !== 'salary'), 'unloaded'],
            }, rows, nameOf)).toEqual({ scope: '', names: ['locale'] });
        });

        it('answers a Promise for an asynchronous check', async () => {
            const output = narrowKeyValueSelection({
                scope: '',
                names: undefined,
                keyValueGate: async (names) => names.filter((name) => name === 'salary'),
            }, rows, nameOf);

            expect(output).toBeInstanceOf(Promise);
            expect(await output).toEqual({ scope: '', names: ['salary'] });
        });

        it('never asks the check without loaded names', () => {
            const keyValueGate = vi.fn((names: string[]) => names);

            expect(narrowKeyValueSelection({
                scope: '',
                names: undefined,
                keyValueGate,
            }, [], nameOf)).toEqual({ scope: '', names: [] });
            expect(keyValueGate).not.toHaveBeenCalled();
        });
    });
});
