/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, IField } from '@rapiq/core';
import {
    and,
    elemMatch,
    isObject,
    isPropertySet,
} from '@rapiq/core';
import type { Predicate, Projector } from '../../types';
import { FiltersVisitor } from '../filters';
import type { FiltersVisitorOptions } from '../filters';

/**
 * The visibility gates of one relation level: a predicate per gated
 * property name, a predicate over the keys of a map property (the name
 * suffix condition of a whole-prefix read, hiding the keys below the
 * prefix that fail it), plus the deeper levels reached by a dotted field
 * name.
 */
type GateNode = {
    gates: Map<string, Predicate>,
    nameSuffixConditions: Map<string, (key: string) => boolean>,
    children: Map<string, GateNode>
};

function createGateNode() : GateNode {
    return {
        gates: new Map(),
        nameSuffixConditions: new Map(),
        children: new Map(),
    };
}

/**
 * The property a name suffix condition is evaluated through: its leaves
 * name `ITSELF`, the element of an `elemMatch` over a one-key list.
 */
const NAME_SUFFIX_PROPERTY = 'keys';

/**
 * Drop the keys of a map that fail `keep`; the map itself is kept, by
 * reference when nothing is dropped.
 */
function redactKeys(map: Record<string, any>, keep: (key: string) => boolean) : Record<string, any> {
    const keys = Object.keys(map);
    const kept = keys.filter((key) => keep(key));

    if (kept.length === keys.length) {
        return map;
    }

    const output : Record<string, any> = {};

    for (const key of kept) {
        Object.defineProperty(output, key, {
            value: map[key],
            enumerable: true,
            writable: true,
            configurable: true,
        });
    }

    return output;
}

/**
 * The conditions of the field nodes of one name, before they are
 * compiled: every node's condition must hold.
 */
type GateDraft = {
    conditions: Map<string, ICondition[]>,
    nameSuffixConditions: Map<string, ICondition[]>,
};

function pushCondition(map: Map<string, ICondition[]>, name: string, condition: ICondition) : void {
    const list = map.get(name);

    if (list) {
        list.push(condition);
    } else {
        map.set(name, [condition]);
    }
}

function conjoin(conditions: ICondition[]) : ICondition {
    return conditions.length === 1 ? conditions[0] as ICondition : and(...conditions);
}

function descend(node: GateNode, segments: string[]) : GateNode {
    let current = node;

    for (const segment_ of segments) {
        const segment = segment_ as string;

        let child = current.children.get(segment);

        if (!child) {
            child = createGateNode();
            current.children.set(segment, child);
        }

        current = child;
    }

    return current;
}

/**
 * Redact one level: a gated property is dropped from the output when
 * the record it is read from fails the gate condition. Copy-on-write:
 * a record with nothing to hide is passed through by reference.
 */
function redact(node: GateNode, input: unknown) : unknown {
    if (Array.isArray(input)) {
        let changed = false;

        const output = input.map((element) => {
            const value = redact(node, element);

            if (value !== element) {
                changed = true;
            }

            return value;
        });

        return changed ? output : input;
    }

    if (!isObject(input)) {
        return input;
    }

    let output : Record<string, any> = input;
    const detach = () : Record<string, any> => {
        if (output === input) {
            // keep the prototype: on the sql/typeorm post-fetch path the
            // inputs are entity class instances, and a redacted row must
            // not silently degrade to a plain object while its untouched
            // siblings stay instances.
            output = Object.assign(
                Object.create(Object.getPrototypeOf(input)),
                input,
            );
        }

        return output;
    };

    // the gates read from the untouched input, so a redacted
    // sibling can never influence another gate's verdict.
    node.gates.forEach((predicate, name) => {
        if (isPropertySet(input, name) && !predicate(input)) {
            delete detach()[name];
        }
    });

    node.children.forEach((child, segment) => {
        // presence is checked on OUTPUT: a property this level's own gate
        // just deleted must stay deleted; descending via the input would
        // resurrect it in child-redacted form.
        if (!isPropertySet(output, segment)) {
            return;
        }

        const value = redact(child, input[segment]);

        if (value !== input[segment]) {
            detach()[segment] = value;
        }
    });

    // after the children: a name suffix condition narrows the map they
    // left.
    node.nameSuffixConditions.forEach((keep, name) => {
        if (!isPropertySet(output, name) || !isObject(output[name])) {
            return;
        }

        const value = redactKeys(output[name], keep);

        if (value !== output[name]) {
            detach()[name] = value;
        }
    });

    return output;
}

/**
 * Compile the conditions carried by the given field nodes (each per-row
 * condition, and the name suffix condition of a whole-prefix read) into a
 * single redactor, or `undefined` if no field carries one. A name suffix
 * condition keeps only the keys of the map at its field that satisfy it,
 * compared case-sensitively: it is server-authored, and this pass is
 * where it is enforced for every backend.
 *
 * Two field nodes of one name (a merge may leave both) hide what either
 * hides: their conditions are conjoined, never replaced.
 *
 * A gate condition is evaluated against the record the gated property is
 * read from. For a dotted name (`client.secret`) that is the related
 * record, so the condition's own field names stay relative to it, matching
 * how the projector resolves the same path. Every element of a to-many
 * relation is gated on its own.
 */
export function createFieldConditionRedactor<T = Record<string, any>>(
    fields: IField[],
    options: FiltersVisitorOptions = {},
) : Projector<T> | undefined {
    const root = createGateNode();
    const drafts = new Map<GateNode, GateDraft>();
    let count = 0;

    const visitor = new FiltersVisitor(options);
    // a name suffix condition is server-authored: compared
    // case-sensitively, whatever a backend's collation did in its load.
    const nameSuffixVisitor = new FiltersVisitor({ ...options, caseSensitive: true });

    for (const field of fields) {
        const { condition, nameSuffixCondition } = field;

        if (!condition && !nameSuffixCondition) {
            continue;
        }

        const segments = field.name.split('.');
        const name = segments.pop() as string;
        const node = descend(root, segments);
        let draft = drafts.get(node);

        if (!draft) {
            draft = { conditions: new Map(), nameSuffixConditions: new Map() };
            drafts.set(node, draft);
        }

        if (condition) {
            pushCondition(draft.conditions, name, condition);
        }

        if (nameSuffixCondition) {
            pushCondition(draft.nameSuffixConditions, name, nameSuffixCondition);
        }

        count++;
    }

    if (count === 0) {
        return undefined;
    }

    // compiled once, never per record.
    drafts.forEach((draft, node) => {
        draft.conditions.forEach((conditions, name) => {
            node.gates.set(name, visitor.compile(conjoin(conditions)));
        });

        draft.nameSuffixConditions.forEach((conditions, name) => {
            const predicate = nameSuffixVisitor.compile(elemMatch(NAME_SUFFIX_PROPERTY, conjoin(conditions)));

            node.nameSuffixConditions.set(name, (key) => predicate({ [NAME_SUFFIX_PROPERTY]: [key] }));
        });
    });

    return (input) => redact(root, input) as T;
}
