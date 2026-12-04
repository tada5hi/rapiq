/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { ITSELF } from '@rapiq/core';
import type { GraphOverrides } from '../../model/fixtures';
import { defineGraph } from '../../model/fixtures';
import type { GraphModel } from '../../model/types';
import type { Verdict } from '../../oracle/core';
import { checkFieldKey } from '../../oracle/fields';
import { checkFilterKey } from '../../oracle/filters';

// Invariant: each rule the fields and filters keys share permits and refuses as its documentation states.

type Check = (model: GraphModel) => Verdict;

const filter = (path: string) : Check => (model) => checkFilterKey(model, path);
const field = (path: string) : Check => (model) => checkFieldKey(model, path);

const CASES : [string, GraphOverrides, Check, boolean][] = [
    ['permits a hop through a declared relation', {}, filter('owner.name'), true],
    ['refuses a hop through a column', {}, filter('meta.name'), false],
    ['binds an undeclared name to the schema registered under it', {}, field('s1.name'), true],
    ['refuses that name once the relations are restricted', { s0: { relationsAllowed: ['owner'] } }, field('s1.name'), false],
    ['refuses a relation outside relations.allowed', { s0: { relationsAllowed: ['items'] } }, field('owner.name'), false],
    ['counts relations.default as allowed', { s0: { relationsAllowed: ['owner'], relationsDefault: ['items'] } }, filter('items.name'), true],
    ['makes relations.default alone the allow-list', { s0: { relationsDefault: ['items'] } }, filter('owner.name'), false],
    ['refuses every hop of a strict schema without relation list', { s0: { strict: true } }, filter('owner.id'), false],
    ['refuses every hop for an empty relations.allowed', { s0: { relationsAllowed: [] } }, filter('owner.id'), false],
    ['refuses a hop the relations hook denies', { s0: { deny: { relations: ['owner'] } } }, field('owner.id'), false],
    ['permits a hop the relations hook accepts', { s0: { deny: { relations: ['owner'] } } }, field('items.id'), true],
    ['judges a nested hop by the hook of the schema it leaves', { s2: { deny: { relations: ['owner'] } } }, filter('items.owner.id'), false],
    ['permits any identifier as an open leaf', {}, field('nope'), true],
    ['refuses an unlisted leaf under strict', { s0: { strict: true } }, field('nope'), false],
    ['refuses a leaf outside a declared allow-list', { s0: { allowed: { filters: ['id'] } } }, filter('name'), false],
    ['permits a leaf inside a declared allow-list', { s0: { allowed: { filters: ['id'] } } }, filter('id'), true],
    ['refuses a reserved leaf on an open schema', {}, filter('constructor'), false],
    ['refuses a reserved relation segment', {}, field('prototype.id'), false],
    ['refuses a malformed key', {}, filter('a..b'), false],
    ['refuses a non-identifier leaf', {}, field('1st'), false],
    ['refuses ITSELF outside an interior', {}, filter(ITSELF), false],
    ['refuses a name the parameter hook denies', { s0: { deny: { fields: ['secret'] } } }, field('secret'), false],
    ['leaves a name another parameter hook denies', { s0: { deny: { fields: ['secret'] } } }, filter('secret'), true],
    ['judges a dotted leaf by the related schema', { s1: { allowed: { filters: ['id'] } } }, filter('owner.name'), false],
    ['permits a key-value key', {}, filter('attributes.app.theme'), true],
    ['applies no column allow-list to a key-value key', { s0: { allowed: { fields: ['id'] } } }, field('attributes.theme'), true],
    ['refuses a key-value key behind a refused relation', { s0: { relationsAllowed: ['owner'] } }, filter('attributes.theme'), false],
    ['refuses a reserved key-value key segment', {}, field('attributes.app.__proto__'), false],
    ['refuses a key-value key the root hook denies by full name', { s0: { deny: { filters: ['attributes.app.theme'] } } }, filter('attributes.app.theme'), false],
    ['refuses the bare key-value name', {}, filter('attributes'), false],
    ['refuses a key-value relation below the root', {}, field('parent.attributes.theme'), false],
];

describe('policy/oracle (shared rules)', () => {
    it.each(CASES)('%s', (_, overrides, check, permitted) => {
        expect(check(defineGraph(overrides)).permitted).toBe(permitted);
    });
});
