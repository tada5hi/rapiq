/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { collectLoadKeys } from '@rapiq/adapter-kit';
import type { PathKey } from '@rapiq/adapter-kit';
import type { IFields, ObjectLiteral } from '@rapiq/core';
import {
    FieldOperator,
    ITSELF,
    collectConditionFields,
    isObject,
    isPropertySet,
    toIssuePath,
} from '@rapiq/core';
import type {
    Args,
    Selection,
    SelectionKeys,
    SelectionNode,
} from './types';

function createNode(path = '') : SelectionNode {
    return {
        picks: new Set(),
        children: new Map(),
        operands: new Set(),
        claimed: new Set(),
        required: new Set(),
        path,
        whole: false,
        refined: false,
    };
}

function childOf(node: SelectionNode, segment: string) : SelectionNode {
    let child = node.children.get(segment);

    if (!child) {
        child = createNode(node.path ? `${node.path}.${segment}` : segment);
        node.children.set(segment, child);
    }

    return child;
}

function descend(node: SelectionNode, segments: string[]) : SelectionNode {
    let current = node;

    for (const segment of segments) {
        current = childOf(current, segment);
    }

    return current;
}

/**
 * The keys resolvers claim, reporting a field selected only for them.
 */
type Keys = SelectionKeys | undefined;

function buildSelect(node: SelectionNode, children: Record<string, any>, keys: Keys) : Record<string, any> {
    const select : Record<string, any> = { ...children };

    node.picks.forEach((pick) => {
        // a pick of a selected relation is materialized whole already.
        if (!node.children.has(pick)) {
            select[pick] = true;
        }
    });

    node.operands.forEach((operand) => {
        select[operand] = true;
    });

    // a field a key load reads, selected for it alone.
    node.required.forEach((key) => {
        // own: a field named like an inherited member (`toString`)
        if (isPropertySet(select, key)) {
            return;
        }

        select[key] = true;

        if (keys && keys.append) {
            keys.append(node.path, key);
        }
    });

    // a level narrowed to claimed keys whose loads select no field of it
    // selects its primary key for them: prisma refuses an empty select,
    // and an empty root reads every field.
    if (keys && node.claimed.size > 0 && Object.keys(select).length === 0) {
        for (const key of keys.primaryKey(node.path)) {
            select[key] = true;

            if (keys.append) {
                keys.append(node.path, key);
            }
        }
    }

    return select;
}

function materializeChildren(node: SelectionNode, keys: Keys) : Record<string, any> {
    const output : Record<string, any> = {};

    node.children.forEach((child, name) => {
        output[name] = node.picks.has(name) ?
            materializeWhole(child, keys) :
            materialize(child, keys);
    });

    return output;
}

/**
 * A pick of the property itself wins over a refinement of it:
 * `fields: ['realm', 'realm.name']` hydrates the whole relation,
 * matching the `@rapiq/adapter-memory` projection contract. The
 * relations selected below it stay (the relation of rows a key resolver
 * loads, say): `include` keeps every scalar alongside them. A relation
 * picked whole is never selected sparsely first, so a field a load
 * requires of it is no field appended for the load.
 */
function materializeWhole(node: SelectionNode, keys: Keys) : true | Record<string, any> {
    if (node.args) {
        return materialize(node, keys);
    }

    const children = materializeChildren(node, keys);

    return Object.keys(children).length > 0 ? { include: children } : true;
}

function materialize(node: SelectionNode, keys: Keys) : true | Record<string, any> {
    if (node.args) {
        return Object.keys(node.args).length > 0 ? node.args : true;
    }

    const children = materializeChildren(node, keys);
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
        return { select: buildSelect(node, children, keys) };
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
 * its records like a pick, and its resolver's loads select the relations
 * of rows it is mounted from and, on a level projected sparsely, the
 * fields they require; a level they leave without a field selects its
 * primary key (`keys.primaryKey`). Each field selected only for them is
 * reported through `keys.append`.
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
        // an empty path (the root) has no segment; a field name is split
        // at the dots only (`metric[0]` is a field of its own).
        const segments = key ? toIssuePath(key.path) : field.name.split('.');
        const last = key ? field.name : segments.pop() as string;

        root.refined = true;

        let current = root;

        for (const segment of segments) {
            current = childOf(current, segment);
            current.refined = true;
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
        // relative to the record the key belongs to.
        const key = keys ? keys.claimed(field.name) : undefined;
        const prefix = key ? toIssuePath(key.path) : field.name.split('.').slice(0, -1);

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
    // selecting one itself. The fields a load requires are selected on
    // a level projected sparsely; a level read whole has them anyway.
    for (const load of keys ? keys.loads : []) {
        const node = descend(root, toIssuePath(load.path));

        if (typeof load.relation !== 'undefined') {
            const child = childOf(node, load.relation);

            child.args = load.args === true || typeof load.args === 'undefined' ? {} : load.args;
        }

        collectLoadKeys(load).forEach((key) => node.required.add(key));
    }

    const children = materializeChildren(root, keys);
    const hasChildren = Object.keys(children).length > 0;

    if (root.refined) {
        const select = buildSelect(root, children, keys);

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
 * Make the root of the merged `args` hold the fields `keys` its loads
 * require where the caller's base narrows it and the query left it to
 * the base (no fieldset): a `select` gains them, an `omit` stops
 * omitting them. A root the query narrows carries them already (see
 * `buildSelection()`), a root read whole every field, and a field the
 * base selects itself is no addition. Answers the fields added for the
 * loads alone. The base's own objects are never changed.
 */
export function requireBaselineFields(args: Args, keys: string[]) : string[] {
    const level = args as ObjectLiteral;
    const added : string[] = [];

    for (const key of keys) {
        if (isObject(level.select)) {
            if (!isPropertySet(level.select, key) || !level.select[key]) {
                level.select = { ...level.select, [key]: true };
                added.push(key);
            }
        } else if (isObject(level.omit) && isPropertySet(level.omit, key) && level.omit[key]) {
            level.omit = { ...level.omit, [key]: false };
            added.push(key);
        }
    }

    return added;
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
export function collectOperandKeys(selection: unknown, plain: unknown, path = '') : PathKey[] {
    const entries = levelEntries(selection);
    const plainEntries = levelEntries(plain);

    if (!entries || !plainEntries) {
        return [];
    }

    const output : PathKey[] = [];

    for (const [key, entry] of Object.entries(entries)) {
        if (!(key in plainEntries)) {
            output.push({ path, name: key });

            continue;
        }

        output.push(...collectOperandKeys(
            entry,
            plainEntries[key],
            path.length > 0 ? `${path}.${key}` : key,
        ));
    }

    return output;
}
