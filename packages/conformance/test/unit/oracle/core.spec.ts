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

const WILDCARD = { s0: { allowed: { fields: ['attributes.*'], filters: ['attributes.*'] } } };

const CASES : [string, GraphOverrides, Check, boolean][] = [
    ['permits a hop through a declared relation', {}, filter('owner.name'), true],
    ['refuses a hop through a column', {}, filter('meta.name'), false],
    ['refuses an undeclared name, even one a schema is registered under (#1106)', {}, field('s1.name'), false],
    ['refuses it for filters too', {}, filter('s1.name'), false],
    ['permits it for filters when an allow-list entry names a path through it', { s0: { allowed: { filters: ['s1.name'] } } }, filter('s1.name'), true],
    ['keeps a strict schema closed to it', { s0: { strict: true, allowed: { filters: ['s1.name'] } } }, filter('s1.name'), false],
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
    ['admits a dotted key below a wildcard prefix as one key', WILDCARD, filter('attributes.app.theme'), true],
    ['admits a free-form key below a wildcard prefix', WILDCARD, field('attributes.oidc:sub'), true],
    ['refuses a key outside the free-form grammar', WILDCARD, filter('attributes.-x'), false],
    ['refuses a reserved segment below a wildcard prefix', WILDCARD, field('attributes.app.constructor'), false],
    ['refuses an empty key below a wildcard prefix', WILDCARD, filter('attributes.'), false],
    ['refuses a key below a prefix the parameter does not declare', { s0: { allowed: { filters: ['attributes.*'] } } }, field('attributes.x'), false],
    ['applies a wildcard below a relation', { s1: { allowed: { filters: ['attributes.*'] } } }, filter('owner.attributes.x'), true],
    ['judges a wildcard key by the hook under its full name', { s0: { ...WILDCARD.s0, deny: { filters: ['attributes.secret'] } } }, filter('attributes.secret'), false],
];

describe('policy/oracle (shared rules)', () => {
    it.each(CASES)('%s', (_, overrides, check, permitted) => {
        expect(check(defineGraph(overrides)).permitted).toBe(permitted);
    });
});
