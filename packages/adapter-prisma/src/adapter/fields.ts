/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IFields } from '@rapiq/core';
import { FieldOperator, ITSELF, collectConditionFields } from '@rapiq/core';
import type { Selection, SelectionKeyValue, SelectionNode } from './types';

function createNode() : SelectionNode {
    return {
        picks: new Set(),
        children: new Map(),
        operands: new Set(),
        served: new Set(),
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
 * matching the `@rapiq/adapter-memory` projection contract.
 */
function buildSelect(node: SelectionNode, children: Record<string, any>) : Record<string, any> {
    const select : Record<string, any> = { ...children };

    node.picks.forEach((pick) => {
        select[pick] = true;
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
    if (node.whole && node.picks.size === 0 && node.served.size === 0) {
        if (hasChildren) {
            return { include: children };
        }

        return true;
    }

    if (node.picks.size > 0 || node.served.size > 0 || node.operands.size > 0 || hasChildren) {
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
 */
export function buildSelection(
    fields: IFields,
    relationPaths: string[],
    keyValue?: SelectionKeyValue,
) : Selection {
    const root = createNode();

    for (const field of fields.value) {
        if (field.operator === FieldOperator.EXCLUDE) {
            continue;
        }

        // a served name narrows its scope like a pick, but is read
        // from the source relation added below.
        const scope = keyValue ? keyValue.scopeOf(field.name) : undefined;
        const served = typeof scope !== 'undefined';

        const segments = served ?
            (scope as string).split('.').filter((segment) => segment.length > 0) :
            field.name.split('.');
        const last = served ? field.name : segments.pop() as string;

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

        if (served) {
            current.served.add(last);
        } else {
            current.picks.add(last);
        }
    }

    // Force-project the leaf columns a field visibility gate reads
    // (`Field.condition`, rapiq#830): the gate is enforced after the fetch
    // against the rows this selection produces, and a missing operand would
    // over-redact an eq-style gate and let a negated gate disclose. Operands
    // ride as select-only entries — they never count as picks for the
    // include-narrowing veto (#847), and a whole level covers them anyway.
    for (const field of fields.value) {
        if (!field.condition || field.operator === FieldOperator.EXCLUDE) {
            continue;
        }

        // A gate is evaluated against the record its field is read from: a
        // gate on `items.secret` has operands relative to the item record.
        const prefix = field.name.split('.');

        prefix.pop();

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

    for (const load of keyValue?.loads || []) {
        const node = descend(root, load.scope.split('.').filter((segment) => segment.length > 0));
        const existing = node.children.get(load.relation);

        if (existing) {
            // the query selects the relation itself: its rows are read
            // as selected, with the fields the mount needs (a relation
            // selected whole carries them anyway); hydrate strips the
            // ones the query did not pick.
            load.fields.forEach((name) => existing.operands.add(name));

            continue;
        }

        if (node.picks.has(load.relation)) {
            continue;
        }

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
