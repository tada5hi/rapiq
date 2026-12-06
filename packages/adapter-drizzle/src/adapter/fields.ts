/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { collectLoadKeys } from '@rapiq/adapter-kit';
import type { PathKey } from '@rapiq/adapter-kit';
import type { IFields } from '@rapiq/core';
import {
    FieldOperator,
    ITSELF,
    collectConditionFields,
    isPropertySet,
    toIssuePath,
} from '@rapiq/core';
import type { IMetadata } from '../metadata';
import type {
    FindManyConfig,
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
 * The keys resolvers claim, reporting a column selected only for them.
 */
type Keys = SelectionKeys | undefined;

/**
 * The `columns` of a level; `traverses` when it loads a relation through
 * `with` as well.
 */
function buildColumns(node: SelectionNode, keys: Keys, traverses: boolean) : Record<string, boolean> {
    const columns : Record<string, boolean> = {};

    node.picks.forEach((pick) => {
        // a pick of a selected relation is no column (see materialize).
        if (!node.children.has(pick)) {
            columns[pick] = true;
        }
    });

    node.operands.forEach((operand) => {
        columns[operand] = true;
    });

    // a column a key load reads, selected for it alone.
    node.required.forEach((key) => {
        // own: a column named like an inherited member (`toString`)
        if (isPropertySet(columns, key)) {
            return;
        }

        columns[key] = true;

        if (keys && keys.append) {
            keys.append(node.path, key);
        }
    });

    // a level narrowed to claimed keys whose loads select nothing of it
    // selects its primary key for them: the engine refuses a level
    // selecting no column and loading no relation.
    if (keys && node.claimed.size > 0 && !traverses && Object.keys(columns).length === 0) {
        for (const key of keys.primaryKey(node.path)) {
            columns[key] = true;

            if (keys.append) {
                keys.append(node.path, key);
            }
        }
    }

    return columns;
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
 * loads, say): `with` alone keeps every scalar alongside them.
 */
function materializeWhole(node: SelectionNode, keys: Keys) : true | Record<string, any> {
    if (node.args) {
        return materialize(node, keys);
    }

    const children = materializeChildren(node, keys);

    return Object.keys(children).length > 0 ? { with: children } : true;
}

function materialize(node: SelectionNode, keys: Keys) : true | Record<string, any> {
    if (node.args) {
        return Object.keys(node.args).length > 0 ? node.args : true;
    }

    const children = materializeChildren(node, keys);
    const hasChildren = Object.keys(children).length > 0;

    // an explicitly included relation without direct picks is
    // hydrated whole; deeper relations still have to be declared, and
    // `with` alone keeps every scalar of the level alongside them.
    // Direct picks narrow the include to the fieldset instead (#847).
    if (node.whole && node.picks.size === 0 && node.claimed.size === 0) {
        if (hasChildren) {
            return { with: children };
        }

        return true;
    }

    if (node.picks.size > 0 || node.claimed.size > 0 || node.operands.size > 0 || hasChildren) {
        // an empty `columns` object is deliberate: a level reached
        // only to traverse deeper (or narrowed away entirely) keeps
        // no scalar of its own, matching the sparse `select` the
        // prisma adapter emits.
        const output : Record<string, any> = { columns: buildColumns(node, keys, hasChildren) };

        if (hasChildren) {
            output.with = children;
        }

        return output;
    }

    return true;
}

/**
 * The `columns` / `with` fragment of the config object; empty when
 * neither fields nor relations were requested.
 *
 * Unlike prisma's `select`/`include`, drizzle keeps scalar selection
 * (`columns`) and relation hydration (`with`) in separate keys that
 * compose at every level. Excluded fields are simply not projected,
 * the resolution every other rapiq backend applies.
 *
 * A key a resolver claims (`keys`) is no column: it narrows the level of
 * its records like a pick, and its resolver's loads add the relations of
 * rows it is mounted from to `with` and, on a level projected sparsely,
 * the columns they require to `columns`; a level they leave without a
 * column and a relation selects its primary key (`keys.primaryKey`).
 * Each column selected only for them is reported through `keys.append`.
 */
export function buildSelection(
    fields: IFields,
    relationPaths: string[],
    metadata?: IMetadata,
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
    // (`Field.condition`, rapiq#830): the condition is applied after
    // the fetch against the rows this selection produces, and a missing
    // operand would over-redact an eq-style condition and let a negated
    // condition disclose. Operands ride as select-only entries: they
    // never count as picks for the include-narrowing veto (#847), and a
    // whole level covers them anyway.
    for (const field of fields.value) {
        if (!field.condition || field.operator === FieldOperator.EXCLUDE) {
            continue;
        }

        // A condition is evaluated against the record its field is read
        // from: a condition on `items.secret` has operands relative to
        // the item record, one on a claimed key (`attributes.app.theme`)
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

            // an operand that addresses a RELATION (a presence test
            // like exists('realm')) is not a column key in drizzle:
            // it hydrates through `with` instead, which is what the
            // post-fetch condition evaluation needs to see the value.
            // Widening-only, so the #847 narrowing veto is untouched.
            if (metadata && metadata.isRelation(segments.join('.')) === true) {
                descend(root, segments).whole = true;

                continue;
            }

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
    // selecting one itself. The columns a load requires are selected on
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

    const output : Selection = {};

    if (root.refined) {
        // possibly `{}`: a fields parameter that picks only relation
        // columns narrows the root to no scalars at all, exactly like
        // the sparse root `select` of the prisma adapter. A root that
        // was never refined projects whole, which covers any condition
        // operands on it.
        output.columns = buildColumns(root, keys, hasChildren);
    }

    if (hasChildren) {
        output.with = children;
    }

    return output;
}

function isLevel(input: unknown) : input is Record<string, any> {
    return typeof input === 'object' && input !== null;
}

/**
 * Add what `extra` selects to `level` (both a `with` entry or a level of
 * the config) without narrowing it: a level holding every column
 * (`true`, or no `columns`) stays whole, a `columns` object gains the
 * columns of `extra`, and the `with` entries merge recursively.
 *
 * The force-projected condition operands extend a baseline this way
 * (rapiq#1069): unlike a relation the fieldset selects, an operand must
 * not replace the baseline entry of its relation.
 */
export function extendSelection(level: unknown, extra: unknown) : unknown {
    if (!isLevel(extra)) {
        // `true`: the relation is hydrated, which any entry already is
        return typeof level === 'undefined' ? extra : level;
    }

    if (!isLevel(level)) {
        if (typeof level === 'undefined') {
            return extra;
        }

        // every column already; only the relations below are missing
        return isLevel(extra.with) ? { with: extra.with } : level;
    }

    const output : Record<string, any> = { ...level };

    if (isLevel(level.columns) && isLevel(extra.columns)) {
        output.columns = { ...level.columns, ...extra.columns };
    }

    if (isLevel(extra.with)) {
        const entries : Record<string, any> = isLevel(level.with) ? { ...level.with } : {};

        for (const [key, entry] of Object.entries(extra.with)) {
            entries[key] = extendSelection(entries[key], entry);
        }

        output.with = entries;
    }

    return output;
}

/**
 * Make the root of the merged `config` hold the columns `keys` its loads
 * require where the caller's base narrows it with `columns` and the
 * query left it to the base (no fieldset): `columns` selecting some
 * gains them, `columns` excluding some (`false` entries only) stops
 * excluding them. A root the query narrows carries them already (see
 * `buildSelection()`), a root read whole every column, and a column the
 * base selects itself is no addition. Answers the columns added for the
 * loads alone. The base's own objects are never changed.
 */
export function requireBaselineColumns(config: FindManyConfig, keys: string[]) : string[] {
    const added : string[] = [];

    for (const key of keys) {
        const { columns } = config;

        if (!isLevel(columns)) {
            break;
        }

        const values = Object.values(columns);
        const own = isPropertySet(columns, key);

        // drizzle reads `{}` as no column at all, and `false` entries
        // as exclusions only while no entry is `true`.
        if (values.length === 0 || values.includes(true)) {
            if (!own || columns[key] !== true) {
                config.columns = { ...columns, [key]: true };
                added.push(key);
            }
        } else if (own && columns[key] === false) {
            const rest = { ...columns };

            delete rest[key];

            if (Object.keys(rest).length > 0) {
                config.columns = rest;
            } else {
                delete config.columns;
            }

            added.push(key);
        }
    }

    return added;
}

/**
 * The keys a selection (`{ columns, with }`, a level of the config)
 * holds that `plain`, the same selection without the force-projected
 * condition operands, does not: the columns and relations selected only
 * for the post-fetch pass of the field conditions (rapiq#830).
 */
export function collectOperandKeys(selection: unknown, plain: unknown, path = '') : PathKey[] {
    if (!isLevel(selection) || !isLevel(plain)) {
        return [];
    }

    const output : PathKey[] = [];

    if (isLevel(selection.columns) && isLevel(plain.columns)) {
        for (const key of Object.keys(selection.columns)) {
            if (!(key in plain.columns)) {
                output.push({ path, name: key });
            }
        }
    }

    if (isLevel(selection.with)) {
        const plainWith = isLevel(plain.with) ? plain.with : {};

        for (const [key, entry] of Object.entries(selection.with)) {
            if (!(key in plainWith)) {
                output.push({ path, name: key });

                continue;
            }

            output.push(...collectOperandKeys(
                entry,
                plainWith[key],
                path.length > 0 ? `${path}.${key}` : key,
            ));
        }
    }

    return output;
}
