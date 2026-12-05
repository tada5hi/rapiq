/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ScopedKey } from '@rapiq/core';
import {
    ITSELF,
    ne,
    not,
    startsWith,
} from '@rapiq/core';
import {
    flatKeyValueMount,
    prefixKeyValueMount,
    selectKeyValueReads,
} from '../../../src';

const settings = flatKeyValueMount(['locale', 'theme']);
const attributes = prefixKeyValueMount('attributes');
const paths = ['', 'user'];
const serves = (scope: string) => paths.includes(scope);

function read(name: string, scope = '', extra: Partial<ScopedKey> = {}) : ScopedKey {
    return {
        scope,
        name,
        ...extra,
    };
}

describe('src/key-value/select', () => {
    describe('flat', () => {
        it('loads every served name of a scope read without a fieldset', () => {
            expect(selectKeyValueReads(settings, { keys: [], scopes: ['', 'user'] }, serves)).toEqual([
                { scope: '', names: ['locale', 'theme'] },
                { scope: 'user', names: ['locale', 'theme'] },
            ]);
        });

        it('loads only the requested names of a scope', () => {
            expect(selectKeyValueReads(settings, {
                keys: [read('locale'), read('theme', 'user')],
                scopes: ['user'],
            }, serves)).toEqual([
                { scope: '', names: ['locale'] },
                { scope: 'user', names: ['theme'] },
            ]);
        });

        it('loads nothing for a scope narrowed to other fields', () => {
            expect(selectKeyValueReads(settings, { keys: [], scopes: [] }, serves)).toEqual([]);
        });

        it('subtracts exclusions', () => {
            expect(selectKeyValueReads(settings, {
                keys: [read('theme', '', { excluded: true }), read('locale', 'user', { excluded: true })],
                scopes: ['', 'user'],
            }, serves)).toEqual([
                { scope: '', names: ['locale'] },
                { scope: 'user', names: ['theme'] },
            ]);
        });

        it('loads nothing when every served name is excluded', () => {
            expect(selectKeyValueReads(settings, {
                keys: [read('theme', '', { excluded: true }), read('locale', '', { excluded: true })],
                scopes: [''],
            }, serves)).toEqual([]);
        });

        it('skips a scope the source does not serve', () => {
            expect(selectKeyValueReads(settings, { keys: [], scopes: ['', 'role'] }, serves)).toEqual([
                { scope: '', names: ['locale', 'theme'] },
            ]);
            expect(selectKeyValueReads(settings, { keys: [], scopes: ['user'] }, (scope) => scope === '')).toEqual([]);
        });
    });

    describe('prefix', () => {
        it('loads every key of a whole-prefix read, leaving its name suffix condition and exclusions to the mount and the post-fetch pass', () => {
            // a load never narrows by a negation: under a case-insensitive
            // collation `not like 'app.%'` or `not in ('salary')` would
            // drop `APP.secret` or `SALARY`, which the case-sensitive
            // post-fetch pass keeps.
            expect(selectKeyValueReads(attributes, {
                keys: [
                    read('attributes', '', { nameSuffixCondition: not(startsWith(ITSELF, 'app.')) }),
                    read('attributes', '', { nameSuffixCondition: ne(ITSELF, 'salary') }),
                    read('attributes.salary', '', { excluded: true }),
                ],
                scopes: [],
            }, serves)).toEqual([{
                scope: '',
                names: undefined,
                excluded: ['salary'],
            }]);
        });

        it('loads the requested keys, dots kept', () => {
            expect(selectKeyValueReads(attributes, {
                keys: [read('attributes.department'), read('attributes.app.theme')],
                scopes: [''],
            }, serves)).toEqual([{ scope: '', names: ['department', 'app.theme'] }]);
        });

        it('never loads a prefix for a read without a fieldset', () => {
            expect(selectKeyValueReads(attributes, { keys: [], scopes: [''] }, serves)).toEqual([]);
        });

        it('serves a prefix below the root', () => {
            expect(selectKeyValueReads(attributes, {
                keys: [read('attributes.department', 'user')],
                scopes: ['user'],
            }, serves)).toEqual([{ scope: 'user', names: ['department'] }]);
        });
    });
});
