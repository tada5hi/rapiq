/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc } from '@fast-check/vitest';
import type { GraphModel, SchemaModel } from '../model/model';
import type { AbstractCondition } from '../support/render';
import {
    ALIAS_POOL,
    COLUMN_POOL,
    KEY_VALUE_KEY_POOL,
    KEY_VALUE_POOL,
    RELATION_POOL,
} from '../model/arbitrary';

const UNKNOWN = 'unknown';
const RESERVED = '__proto__';

function unique(input: string[]) : string[] {
    return [...new Set(input)];
}

function rootOf(model: GraphModel) : SchemaModel {
    return model.schemas[model.root] as SchemaModel;
}

/**
 * Sort keys over `model` as a client spells them: root columns, unknown
 * and reserved names, aliases of the root sorts mapping, relation fields
 * one and two hops deep (also through an alias leaf), a bare relation,
 * and the bare key-value names with their keys (never sortable).
 */
function sortCandidates(model: GraphModel) : string[] {
    const root = rootOf(model);
    const leaves = [...COLUMN_POOL, UNKNOWN, ...ALIAS_POOL];
    const output = [...leaves, RESERVED, ...Object.keys(root.mapping.sorts), ...RELATION_POOL];

    for (const relation of RELATION_POOL) {
        output.push(...leaves.map((leaf) => `${relation}.${leaf}`), `${relation}.${RESERVED}`);

        for (const nested of RELATION_POOL) {
            output.push(`${relation}.${nested}.id`, `${relation}.${nested}.name`);
        }
    }

    for (const relation of KEY_VALUE_POOL) {
        output.push(relation, ...KEY_VALUE_KEY_POOL.map((key) => `${relation}.${key}`));
    }

    return unique(output);
}

/**
 * Keys that resolve on the root: its sortable (or, open, declared)
 * columns, preferred so a run keeps real sorts.
 */
function preferredSorts(model: GraphModel) : string[] {
    const root = rootOf(model);
    const output = [...(root.allowed.sorts ?? root.columns)];

    for (const [relation, target] of Object.entries(root.relations)) {
        const schema = model.schemas[target];

        for (const column of schema?.allowed.sorts ?? schema?.columns ?? []) {
            output.push(`${relation}.${column}`);
        }
    }

    return unique(output);
}

/**
 * A sorts parameter over `model`: up to five keys, each ascending or
 * descending (`-` prefix), from {@link sortCandidates}.
 */
export function sortsInput(model: GraphModel) : fc.Arbitrary<string[]> {
    const all = sortCandidates(model);
    const good = preferredSorts(model);
    const key = good.length > 0 ?
        fc.oneof(
            { arbitrary: fc.constantFrom(...good), weight: 3 },
            { arbitrary: fc.constantFrom(...all), weight: 2 },
        ) :
        fc.constantFrom(...all);

    return fc.array(
        fc.tuple(key, fc.boolean()).map(([name, descending]) => (descending ? `-${name}` : name)),
        { maxLength: 5 },
    );
}

/**
 * Include paths over `model`: relations one to three hops deep, the
 * key-value names (also with a key below them), unknown and reserved
 * names, and aliases of the root relations mapping (also as the head of
 * a dotted path).
 */
function relationCandidates(model: GraphModel) : string[] {
    const root = rootOf(model);
    const aliases = Object.keys(root.mapping.relations);
    const output = [...RELATION_POOL, ...KEY_VALUE_POOL, UNKNOWN, RESERVED, ...aliases];

    for (const relation of [...RELATION_POOL, ...aliases]) {
        for (const nested of RELATION_POOL) {
            output.push(`${relation}.${nested}`, `${relation}.${nested}.${RELATION_POOL[0]}`);
        }

        output.push(`${relation}.${UNKNOWN}`);
    }

    for (const relation of KEY_VALUE_POOL) {
        output.push(`${relation}.${KEY_VALUE_KEY_POOL[0]}`);
    }

    return unique(output);
}

/**
 * A relations parameter over `model`: absent (the root's
 * `relations.default` applies), blank (read as absent), or up to four
 * include paths from {@link relationCandidates}.
 */
export function relationsInput(model: GraphModel) : fc.Arbitrary<string[] | undefined> {
    return fc.oneof(
        { arbitrary: fc.constant(undefined), weight: 2 },
        { arbitrary: fc.constant([] as string[]), weight: 1 },
        {
            arbitrary: fc.array(fc.constantFrom(...relationCandidates(model)), { minLength: 1, maxLength: 4 }),
            weight: 4,
        },
    );
}

/**
 * A single filter leaf whose key traverses one relation of the root,
 * preferring a relation of its `relations.default`: what a client sends
 * to reach a relation the default includes (relations.md, Default
 * includes: the bypass covers the include only).
 */
export function traversalInput(model: GraphModel) : fc.Arbitrary<AbstractCondition> {
    const root = rootOf(model);
    const defaults = (root.relationsDefault ?? []).filter((name) => Object.hasOwn(root.relations, name));
    const relation = defaults.length > 0 ?
        fc.oneof(
            { arbitrary: fc.constantFrom(...defaults), weight: 3 },
            { arbitrary: fc.constantFrom(...RELATION_POOL), weight: 1 },
        ) :
        fc.constantFrom(...RELATION_POOL);

    return relation.map((name) : AbstractCondition => ({
        kind: 'leaf',
        op: 'eq',
        field: `${name}.id`,
        value: '1',
    }));
}
