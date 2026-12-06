/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { SchemaKey } from '@rapiq/core';
import {
    ITSELF,
    ne,
    not,
    startsWith,
} from '@rapiq/core';
import {
    flatKeyValueMount,
    prefixKeyValueMount,
    selectKeyValueRead,
} from '../../../src';

const settings = flatKeyValueMount(['locale', 'theme']);
const attributes = prefixKeyValueMount('attributes');

function read(name: string, extra: Partial<SchemaKey> = {}) : SchemaKey {
    return {
        schema: 'user',
        name,
        ...extra,
    };
}

describe('src/key-value/select', () => {
    describe('flat', () => {
        it('loads every served name of records read without a fieldset', () => {
            expect(selectKeyValueRead(settings, { keys: [], whole: true })).toEqual({ names: ['locale', 'theme'] });
        });

        it('loads only the requested names', () => {
            expect(selectKeyValueRead(settings, { keys: [read('theme')], whole: true })).toEqual({ names: ['theme'] });
        });

        it('loads nothing for records narrowed to other fields', () => {
            expect(selectKeyValueRead(settings, { keys: [], whole: false })).toBeUndefined();
        });

        it('subtracts exclusions', () => {
            expect(selectKeyValueRead(settings, {
                keys: [read('theme', { excluded: true })],
                whole: true,
            })).toEqual({ names: ['locale'] });
        });

        it('loads nothing when every served name is excluded', () => {
            expect(selectKeyValueRead(settings, {
                keys: [read('theme', { excluded: true }), read('locale', { excluded: true })],
                whole: true,
            })).toBeUndefined();
        });
    });

    describe('prefix', () => {
        it('loads every key of a whole-prefix read, leaving its name suffix condition and exclusions to the mount and the post-fetch pass', () => {
            // a load never narrows by a negation: under a case-insensitive
            // collation `not like 'app.%'` or `not in ('salary')` would
            // drop `APP.secret` or `SALARY`, which the case-sensitive
            // post-fetch pass keeps.
            expect(selectKeyValueRead(attributes, {
                keys: [
                    read('attributes', { nameSuffixCondition: not(startsWith(ITSELF, 'app.')) }),
                    read('attributes', { nameSuffixCondition: ne(ITSELF, 'salary') }),
                    read('attributes.salary', { excluded: true }),
                ],
                whole: false,
            })).toEqual({
                names: undefined,
                excluded: ['salary'],
            });
        });

        it('loads the requested keys, dots kept', () => {
            expect(selectKeyValueRead(attributes, {
                keys: [read('attributes.department'), read('attributes.app.theme')],
                whole: true,
            })).toEqual({ names: ['department', 'app.theme'] });
        });

        it('never loads a prefix for a read without a fieldset', () => {
            expect(selectKeyValueRead(attributes, { keys: [], whole: true })).toBeUndefined();
        });
    });
});
