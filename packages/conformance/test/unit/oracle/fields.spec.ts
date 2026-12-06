/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { GraphOverrides } from '../../model/fixtures';
import { defineGraph } from '../../model/fixtures';
import { checkFieldKey } from '../../oracle/fields';
import { checkFilterKey } from '../../oracle/filters';

// Invariant: the fields-only rules (the default as allow-list, the default-include bypass) permit and refuse as documented.

const BOTH = { s0: { allowed: { fields: ['id'] }, fieldsDefault: ['name'] } };
const DEFAULT_ONLY = { s0: { fieldsDefault: ['name'] } };
const BYPASS = {
    s0: { relationsDefault: ['items'], deny: { relations: ['items'] } },
    s2: { allowed: { fields: ['id', 'secret'] }, deny: { fields: ['secret'], relations: ['owner'] } },
};

const CASES : [string, GraphOverrides, string, boolean, boolean][] = [
    ['counts fields.default as allowed', BOTH, 'name', false, true],
    ['refuses a name in neither list', BOTH, 'secret', false, false],
    ['makes fields.default alone the allow-list', DEFAULT_ONLY, 'secret', false, false],
    ['lets the fields hook judge a default name', { s0: { fieldsDefault: ['name'], deny: { fields: ['name'] } } }, 'name', false, false],
    ['judges a client field through a default include by the relations hook', BYPASS, 'items.id', false, false],
    ['lets an implicit field below a default include bypass the relations hook', BYPASS, 'items.id', true, true],
    ['keeps the fields hook for an implicit field', BYPASS, 'items.secret', true, false],
    ['keeps the related allow-list for an implicit field', BYPASS, 'items.name', true, false],
    ['bypasses only the first hop', BYPASS, 'items.owner.id', true, false],
    ['reads a bare wildcard prefix whole', { s0: { allowed: { fields: ['attributes.*'] } } }, 'attributes', false, true],
    ['judges a whole-prefix read under its wildcard entry', { s0: { allowed: { fields: ['attributes.*'] }, deny: { fields: ['attributes.*'] } } }, 'attributes', false, false],
];

describe('policy/oracle (fields)', () => {
    it.each(CASES)('%s', (_, overrides, path, defaulted, permitted) => {
        expect(checkFieldKey(defineGraph(overrides), path, defaulted).permitted).toBe(permitted);
    });

    it('should not apply fields.default to filters', () => {
        expect(checkFilterKey(defineGraph(DEFAULT_ONLY), 'secret').permitted).toBe(true);
    });

    it('should not read a bare wildcard prefix whole in filters', () => {
        expect(checkFilterKey(defineGraph({ s0: { allowed: { filters: ['attributes.*'] } } }), 'attributes').permitted).toBe(false);
    });
});
