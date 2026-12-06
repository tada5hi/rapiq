/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { RecordKey } from '@rapiq/adapter-kit';
import type { IFields } from '@rapiq/core';
import {
    Field,
    FieldOperator,
    Fields,
    ITSELF,
    collectConditionFields,
    toIssuePath,
} from '@rapiq/core';
import type { Selection, SelectionKeys, SelectionNode } from './types';

function createNode() : SelectionNode {
    return {
        picks: new Set(),
        children: new Map(),
        operands: new Set(),
        claimed: new Set(),
        whole: false,
        refined: false,
    };
}

function descend(node: SelectionNode, segments: string[]) : SelectionNode {
    let current = node;

    for (const segment of segments) {
        let child = current.children.get(segment);

        if (!child) {
            child = createNode();
            current.children.set(segment, child);
        }

        current = child;
    }

    return current;
}

/**
 * A pick of the property itself wins over a refinement of it:
 * `fields: ['realm', 'realm.name']` hydrates the whole relation,
 * matching the `@rapiq/adapter-memory` projection contract. The
 * relations selected below it stay (the relation of rows a key resolver
 * loads, say): `include` keeps every scalar alongside them.
 */
function buildSelect(node: SelectionNode, children: Record<string, any>) : Record<string, any> {
    const select : Record<string, any> = { ...children };

    node.picks.forEach((pick) => {
        const child = node.children.get(pick);

        select[pick] = child ? materializeWhole(child) : true;
    });

    node.operands.forEach((operand) => {
        select[operand] = true;
    });

    return select;
}

function materializeChildren(node: SelectionNode) : Record<string, any> {
    const output : Record<string, any> = {};

    node.children.forEach((child, name) => {
        output[name] = materialize(child);
    });

    return output;
}

/**
 * A relation picked whole: every scalar, and the relations selected
 * below it.
 */
function materializeWhole(node: SelectionNode) : true | Record<string, any> {
    if (node.args) {
        return materialize(node);
    }

    const children = materializeChildren(node);

    return Object.keys(children).length > 0 ? { include: children } : true;
}

function materialize(node: SelectionNode) : true | Record<string, any> {
    if (node.args) {
        return Object.keys(node.args).length > 0 ? node.args : true;
    }

    const children = materializeChildren(node);
    const hasChildren = Object.keys(children).length > 0;

    // an explicitly included relation without direct picks is hydrated
    // whole; deeper relations still have to be declared, and `include`
    // keeps every scalar of the level alongside them. Direct picks
    // narrow the include to the fieldset instead (#847).
    if (node.whole && node.picks.size === 0 && node.claimed.size === 0) {
        if (hasChildren) {
            return { include: children };
        }

        return true;
    }

    if (node.picks.size > 0 || node.claimed.size > 0 || node.operands.size > 0 || hasChildren) {
        return { select: buildSelect(node, children) };
    }

    return true;
}

/**
 * The `select` / `include` fragment of the argument object; empty when
 * neither fields nor relations were requested.
 *
 * `select` and `include` are mutually exclusive per level in prisma,
 * so exactly one of them is emitted: a level carrying picks is
 * projected sparsely with `select`, a level that only widens with
 * relations uses `include`. Excluded fields are simply not projected,
 * the resolution every other rapiq backend applies.
 *
 * A key a resolver claims (`keys`) is no field: it narrows the level of
 * its scope like a pick, and its resolver's loads select the relations
 * of rows it is mounted from.
 */
export function buildSelection(
    fields: IFields,
    relationPaths: string[],
    keys?: SelectionKeys,
) : Selection {
    const root = createNode();

    for (const field of fields.value) {
        if (field.operator === FieldOperator.EXCLUDE) {
            continue;
        }

        const key = keys ? keys.claimed(field.name) : undefined;
        // an empty scope (the root) has no segment; a field name is split
        // at the dots only (`metric[0]` is a field of its own).
        const segments = key ? toIssuePath(key.scope) : field.name.split('.');
        const last = key ? field.name : segments.pop() as string;

        root.refined = true;

        let current = root;

        for (const segment of segments) {
            let child = current.children.get(segment);

            if (!child) {
                child = createNode();
                current.children.set(segment, child);
            }

            child.refined = true;
            current = child;
        }

        if (key) {
            current.claimed.add(last);
        } else {
            current.picks.add(last);
        }
    }

    // Force-project the leaf columns a field condition reads
    // (`Field.condition`, rapiq#830): the condition is applied after the
    // fetch against the rows this selection produces, and a missing operand
    // would over-redact an eq-style condition and let a negated condition
    // disclose. Operands ride as select-only entries: they never count as
    // picks for the include-narrowing veto (#847), and a whole level covers
    // them anyway.
    for (const field of fields.value) {
        if (!field.condition || field.operator === FieldOperator.EXCLUDE) {
            continue;
        }

        // A condition is evaluated against the record its field is read
        // from: a condition on `items.secret` has operands relative to the
        // item record, one on a claimed key (`attributes.app.theme`)
        // relative to the record of the key's scope.
        const key = keys ? keys.claimed(field.name) : undefined;
        const prefix = key ? toIssuePath(key.scope) : field.name.split('.').slice(0, -1);

        for (const operand of collectConditionFields(field.condition)) {
            // ITSELF addresses the record (or bound element) itself,
            // never a projectable column.
            if (operand === ITSELF) {
                continue;
            }

            const segments = [...prefix, ...operand.split('.')];
            const last = segments.pop() as string;

            const node = descend(root, segments);

            if (!node.picks.has(last)) {
                node.operands.add(last);
            }
        }
    }

    for (const path of relationPaths) {
        descend(root, path.split('.')).whole = true;
    }

    // a relation of rows is a load's own: the planner refused a query
    // selecting one itself.
    for (const load of keys ? keys.loads : []) {
        const node = descend(root, toIssuePath(load.scope));
        const child = createNode();

        child.args = load.args === true ? {} : load.args;
        node.children.set(load.relation, child);
    }

    const children = materializeChildren(root);
    const hasChildren = Object.keys(children).length > 0;

    if (root.refined) {
        const select = buildSelect(root, children);

        // prisma rejects an empty select.
        if (Object.keys(select).length === 0) {
            return {};
        }

        return { select };
    }

    if (hasChildren) {
        return { include: children };
    }

    return {};
}

/**
 * The fields without their conditions: what the query selects when no
 * operand is force-projected.
 */
export function stripFieldConditions(fields: IFields) : IFields {
    return new Fields(fields.value.map((field) => new Field(field.name, field.operator)));
}

function levelEntries(level: unknown) : Record<string, unknown> | undefined {
    if (typeof level !== 'object' || level === null) {
        return undefined;
    }

    const { select, include } = level as Record<string, unknown>;

    return (select ?? include) as Record<string, unknown> | undefined;
}

/**
 * The keys a selection (`{ select | include }`, a level of `args`)
 * holds that `plain`, the same selection without the force-projected
 * condition operands, does not: the columns and relations selected only
 * for the post-fetch pass of the field conditions (rapiq#830).
 */
export function collectOperandKeys(selection: unknown, plain: unknown, scope = '') : RecordKey[] {
    const entries = levelEntries(selection);
    const plainEntries = levelEntries(plain);

    if (!entries || !plainEntries) {
        return [];
    }

    const output : RecordKey[] = [];

    for (const [key, entry] of Object.entries(entries)) {
        if (!(key in plainEntries)) {
            output.push({ scope, key });

            continue;
        }

        output.push(...collectOperandKeys(
            entry,
            plainEntries[key],
            scope.length > 0 ? `${scope}.${key}` : key,
        ));
    }

    return output;
}
