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
import { checkArrayTarget, checkFilterKey, checkInteriorPath } from '../../oracle/filters';

// Invariant: each filters-only rule (filters.relations, the root hook, array targets and interiors) permits and refuses as documented.

type Check = (model: GraphModel) => Verdict;

const key = (path: string) : Check => (model) => checkFilterKey(model, path);
const target = (...chain: string[]) : Check => (model) => checkArrayTarget(model, chain);
const interior = (chain: string[], path: string) : Check => (model) => checkInteriorPath(model, chain, path);

const RELATIONS = { s0: { relationsAllowed: ['owner'], filtersRelations: ['items'] } };
const ROOT_HOOK = { s0: { deny: { filters: ['owner.secret'] } } };
const ITEMS = { s0: { filtersRelations: ['items'] }, s2: { allowed: { filters: ['id'] } } };
const TAGS = { s0: { arrays: ['tags'] } };
const GATED = {
    s0: {
        arrays: ['tags', 'meta'], 
        allowed: { filters: ['tags'] }, 
        deny: { filters: ['tags'] }, 
    }, 
};

const CASES : [string, GraphOverrides, Check, boolean][] = [
    ['lets filters.relations permit a relation for filters', RELATIONS, key('items.name'), true],
    ['lets filters.relations replace the relations allow-list', RELATIONS, key('owner.name'), false],
    ['keeps the relations allow-list for fields', RELATIONS, (model) => checkFieldKey(model, 'owner.name'), true],
    ['refuses a related leaf the root hook denies by full path', ROOT_HOOK, key('owner.secret'), false],
    ['refuses an interior leaf the root hook denies by full path', ROOT_HOOK, interior(['owner'], 'secret'), false],
    ['permits a related leaf the root hook accepts', ROOT_HOOK, key('owner.name'), true],
    ['refuses a relation target outside the filters relations', ITEMS, target('owner'), false],
    ['judges a relation interior in the target schema', ITEMS, interior(['items'], 'id'), true],
    ['refuses a relation interior outside the target allow-list', ITEMS, interior(['items'], 'name'), false],
    ['reaches no key-value relation from a relation interior', {}, interior(['parent'], 'attributes.theme'), false],
    ['refuses a key-value relation as a target', {}, target('attributes'), false],
    ['opens an element interior for an arrays column', TAGS, interior(['tags'], 'meta.kind'), true],
    ['refuses a reserved element segment', TAGS, interior(['tags'], 'meta.constructor'), false],
    ['opens a single-segment interior for another column', {}, interior(['meta'], 'kind'), true],
    ['refuses a dotted interior of another column', {}, interior(['meta'], 'meta.kind'), false],
    ['permits any column target while arrays is undeclared', {}, target('nope'), true],
    ['refuses a column target of a strict schema without arrays', { s0: { strict: true } }, target('tags'), false],
    ['refuses a column outside a declared arrays', TAGS, target('meta'), false],
    ['refuses every column for an empty arrays', { s0: { arrays: [] } }, target('tags'), false],
    ['keeps relation targets for an empty arrays', { s0: { arrays: [] } }, target('items'), true],
    ['refuses a column target the filters hook denies', GATED, target('tags'), false],
    ['refuses a column target outside the filters allow-list', GATED, target('meta'), false],
    ['resolves a dotted target through its hops', { s2: { arrays: ['tags'] } }, target('items.tags'), true],
    ['nests a relation target in a relation interior', {}, target('owner', 'parent'), true],
    ['judges a nested target by the gate of the schema it leaves', { s2: { relationsAllowed: [] } }, target('items', 'owner'), false],
    ['keeps a nested target in an element opaque', TAGS, target('tags', 'meta.kind'), true],
    ['refuses a nested target in a single-segment interior', {}, target('meta', 'kind'), false],
    ['keeps ITSELF in the scope it sits in', {}, interior(['meta', ITSELF], 'kind'), true],
    ['keeps the single-segment rule below ITSELF', {}, interior(['meta', ITSELF], 'a.b'), false],
    ['permits ITSELF as an interior key', TAGS, interior(['tags'], ITSELF), true],
    ['refuses ITSELF as an outermost target', TAGS, target(ITSELF), false],
    ['refuses ITSELF inside an interior path', TAGS, interior(['tags'], `a.${ITSELF}`), false],
    ['refuses an interior below a refused target', { s0: { arrays: [] } }, interior(['tags'], 'kind'), false],
];

describe('policy/oracle (filters)', () => {
    it.each(CASES)('%s', (_, overrides, check, permitted) => {
        expect(check(defineGraph(overrides)).permitted).toBe(permitted);
    });
});
