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
    isKeyMap,
    isObject,
    isPropertySet,
} from '@rapiq/core';
import type { Predicate, Projector } from '../../types';
import { FiltersVisitor } from '../filters';
import type { FiltersVisitorOptions } from '../filters';

/**
 * The field conditions of one relation level: a predicate per
 * conditioned property name, a predicate over the keys of a map property
 * (the name suffix condition of a whole-prefix read, hiding the keys
 * below the prefix that fail it), a predicate per entry of a key-value
 * map property (a named key below the prefix), plus the deeper levels
 * reached by a dotted field name.
 */
type ConditionNode = {
    conditions: Map<string, Predicate>,
    nameSuffixConditions: Map<string, (key: string) => boolean>,
    entries: Map<string, Map<string, Predicate>>,
    children: Map<string, ConditionNode>
};

function createConditionNode() : ConditionNode {
    return {
        conditions: new Map(),
        nameSuffixConditions: new Map(),
        entries: new Map(),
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
type ConditionDraft = {
    conditions: Map<string, ICondition[]>,
    internal: Set<string>,
    nameSuffixConditions: Map<string, ICondition[]>,
    entries: Map<string, Map<string, ICondition[]>>,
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

function descend(node: ConditionNode, segments: string[]) : ConditionNode {
    let current = node;

    for (const segment_ of segments) {
        const segment = segment_ as string;

        let child = current.children.get(segment);

        if (!child) {
            child = createConditionNode();
            current.children.set(segment, child);
        }

        current = child;
    }

    return current;
}

/**
 * Redact one level: a conditioned property is dropped from the output
 * when the record it is read from fails its condition. Copy-on-write:
 * a record with nothing to hide is passed through by reference.
 */
type Removal = [Record<string, any>, string];

/**
 * Collect what {@link redact} removes, reading the untouched input: a
 * property a condition of `node` denies, the denied entries of a mounted
 * map and the keys a name suffix condition hides. An object reached at
 * `node` before is judged once.
 */
function collect(
    node: ConditionNode,
    input: unknown,
    removals: Removal[],
    visited: Map<ConditionNode, WeakSet<object>>,
) : void {
    if (Array.isArray(input)) {
        for (const element of input) {
            collect(node, element, removals, visited);
        }

        return;
    }

    if (!isObject(input)) {
        return;
    }

    let seen = visited.get(node);

    if (!seen) {
        seen = new WeakSet();
        visited.set(node, seen);
    }

    if (seen.has(input)) {
        return;
    }

    seen.add(input);

    node.conditions.forEach((predicate, name) => {
        if (isPropertySet(input, name) && !predicate(input)) {
            removals.push([input, name]);
        }
    });

    node.entries.forEach((entries, name) => {
        const map = input[name];

        if (!isPropertySet(input, name) || !isKeyMap(map)) {
            return;
        }

        entries.forEach((predicate, entry) => {
            if (isPropertySet(map, entry) && !predicate(input)) {
                removals.push([map, entry]);
            }
        });
    });

    node.children.forEach((child, segment) => {
        if (!isPropertySet(input, segment) || isKeyMap(input[segment])) {
            return;
        }

        collect(child, input[segment], removals, visited);
    });

    node.nameSuffixConditions.forEach((keep, name) => {
        const map = input[name];

        if (!isPropertySet(input, name) || !isObject(map)) {
            return;
        }

        for (const key of Object.keys(map)) {
            if (!keep(key)) {
                removals.push([map, key]);
            }
        }
    });
}

function redact(node: ConditionNode, input: unknown) : unknown {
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

    // the conditions read from the untouched input, so a redacted
    // sibling can never influence another condition's verdict.
    node.conditions.forEach((predicate, name) => {
        if (isPropertySet(input, name) && !predicate(input)) {
            delete detach()[name];
        }
    });

    // a named key of a map a key resolver mounted is a literal entry of
    // it (`app.theme` of `attributes`), read from this record: its
    // condition is judged here, and a failing one removes the entry.
    node.entries.forEach((entries, name) => {
        const map = input[name];

        if (!isPropertySet(output, name) || !isKeyMap(map)) {
            return;
        }

        const hidden = new Set<string>();

        entries.forEach((predicate, entry) => {
            if (isPropertySet(map, entry) && !predicate(input)) {
                hidden.add(entry);
            }
        });

        if (hidden.size > 0) {
            detach()[name] = redactKeys(map, (key) => !hidden.has(key));
        }
    });

    node.children.forEach((child, segment) => {
        // presence is checked on OUTPUT: a property this level's own
        // condition just deleted must stay deleted; descending via the
        // input would resurrect it in child-redacted form. A key-value map
        // holds literal entries, judged above.
        if (!isPropertySet(output, segment) || isKeyMap(input[segment])) {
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
 * A field condition is evaluated against the record the conditioned
 * property is read from. For a dotted name (`client.secret`) that is the
 * related record, so the condition's own field names stay relative to it,
 * matching how the projector resolves the same path. Every element of a
 * to-many relation is judged on its own. A named key below the wildcard
 * prefix of a map a key resolver mounted (`attributes.app.theme`) is the
 * literal entry `app.theme` of that map: its condition is evaluated
 * against the record carrying the map, and a failing one removes that
 * entry alone.
 */
export function createFieldConditionRedactor<T = Record<string, any>>(
    fields: IField[],
    options: FiltersVisitorOptions = {},
) : Projector<T> | undefined {
    const root = compileConditionTree(fields, options);

    if (!root) {
        return undefined;
    }

    return (input) => redact(root, input) as T;
}

/**
 * The in-place form of {@link createFieldConditionRedactor}: removes
 * the properties, and the entries of mounted maps, the field
 * conditions deny (and every internal field) from the given records
 * themselves, keeping their prototypes. Every verdict is read from the
 * untouched records before anything is removed, so a removal never
 * changes another verdict, and an object two records share loses
 * whatever any of them denies. `undefined` when the fields carry
 * nothing to apply.
 */
export function createFieldConditionStripper(
    fields: IField[],
    options: FiltersVisitorOptions = {},
) : ((input: unknown) => void) | undefined {
    const root = compileConditionTree(fields, options);

    if (!root) {
        return undefined;
    }

    return (input) => {
        const removals : Removal[] = [];

        collect(root, input, removals, new Map());

        for (const [target, key] of removals) {
            delete target[key];
        }
    };
}

function compileConditionTree(
    fields: IField[],
    options: FiltersVisitorOptions,
) : ConditionNode | undefined {
    const root = createConditionNode();
    const drafts = new Map<ConditionNode, ConditionDraft>();
    const draftOf = (node: ConditionNode) : ConditionDraft => {
        let draft = drafts.get(node);

        if (!draft) {
            draft = {
                conditions: new Map(),
                internal: new Set(),
                nameSuffixConditions: new Map(),
                entries: new Map(),
            };
            drafts.set(node, draft);
        }

        return draft;
    };
    let count = 0;

    const visitor = new FiltersVisitor(options);
    // a name suffix condition is server-authored: compared
    // case-sensitively, whatever a backend's collation did in its load.
    const nameSuffixVisitor = new FiltersVisitor({ ...options, caseSensitive: true });

    for (const field of fields) {
        const {
            condition,
            nameSuffixCondition,
            internal,
        } = field;

        if (!condition && !nameSuffixCondition && !internal) {
            continue;
        }

        const segments = field.name.split('.');
        const name = segments.pop() as string;
        const draft = draftOf(descend(root, segments));

        // a required column the client must not see (#1105): removed from
        // every row, like a condition no row passes.
        if (internal) {
            draft.internal.add(name);
        }

        if (condition) {
            pushCondition(draft.conditions, name, condition);

            // whether a level holds a key-value map is only known per
            // record: every level of the name may.
            for (let i = 0; i < segments.length; i++) {
                const { entries } = draftOf(descend(root, segments.slice(0, i)));
                const property = segments[i] as string;
                let map = entries.get(property);

                if (!map) {
                    map = new Map();
                    entries.set(property, map);
                }

                pushCondition(map, [...segments.slice(i + 1), name].join('.'), condition);
            }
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
            node.conditions.set(name, visitor.compile(conjoin(conditions)));
        });

        draft.internal.forEach((name) => {
            node.conditions.set(name, () => false);
        });

        draft.nameSuffixConditions.forEach((conditions, name) => {
            const predicate = nameSuffixVisitor.compile(elemMatch(NAME_SUFFIX_PROPERTY, conjoin(conditions)));

            node.nameSuffixConditions.set(name, (key) => predicate({ [NAME_SUFFIX_PROPERTY]: [key] }));
        });

        draft.entries.forEach((entries, name) => {
            const predicates = new Map<string, Predicate>();

            entries.forEach((conditions, entry) => {
                predicates.set(entry, visitor.compile(conjoin(conditions)));
            });

            node.entries.set(name, predicates);
        });
    });

    return root;
}
