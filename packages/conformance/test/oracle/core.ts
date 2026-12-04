/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { ITSELF } from '@rapiq/core';
import type { GraphModel, Parameter, SchemaModel } from '../model/types';
import { rootOf } from '../model/types';

/*
 * The rules every parameter shares, read off the documentation
 * (packages/docs/guide/{schemas,filters,fields,relations}.md), never off
 * ResolutionScope: the oracle judges a canonical, alias-free path from
 * the plain model alone.
 */

export type Verdict = { permitted: true } | { permitted: false, reason: string };

export const PERMIT : Verdict = { permitted: true };

export function refuse(reason: string) : { permitted: false, reason: string } {
    return { permitted: false, reason };
}

/*
 * The name grammar (schemas.md, Reserved names; filters.md, Array
 * columns), restated here because @rapiq/core does not export
 * isPropertyNameValid / isReservedPropertyName.
 */
const IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/u;

export const RESERVED_NAMES = ['__proto__', 'constructor', 'prototype'];

/** Every segment is a non-reserved identifier. */
export function checkIdentifiers(segments: string[]) : Verdict {
    for (const segment of segments) {
        if (!IDENTIFIER.test(segment) || RESERVED_NAMES.includes(segment)) {
            return refuse(`'${segment}' is no identifier or a reserved name`);
        }
    }

    return PERMIT;
}

/**
 * The segments of a key, or the refusal of a malformed key (an empty
 * segment, ITSELF outside an interior) or a reserved segment, which is
 * never a key on any schema (schemas.md, Reserved names).
 */
export function toSegments(path: string) : string[] | { permitted: false, reason: string } {
    const segments = path.split('.');
    const bad = segments.find((segment) => segment === '' || segment === ITSELF || RESERVED_NAMES.includes(segment));

    return typeof bad === 'undefined' ? segments : refuse(`'${path}' is malformed or has a reserved segment`);
}

/** An undeclared list permits everything unless strict; `[]` blocks (schemas.md, Empty vs. absent). */
function isListed(list: string[] | undefined, name: string, strict: boolean) : boolean {
    return typeof list === 'undefined' ? !strict : list.includes(name);
}

/**
 * May `parameter` traverse relation `name` of `schema`? Filters use
 * `filters.relations` when declared (filters.md, Nested fields), else the
 * relations allow-list, where a default counts as allowed (relations.md,
 * Default includes). The relations hook gates every traversal (schemas.md,
 * Rules that apply to every hook) unless `hooked` is false.
 */
export function checkRelationGate(schema: SchemaModel, parameter: Parameter, name: string, hooked = true) : Verdict {
    const listed = typeof schema.relationsAllowed === 'undefined' && typeof schema.relationsDefault === 'undefined' ?
        undefined :
        [...(schema.relationsAllowed ?? []), ...(schema.relationsDefault ?? [])];
    const list = parameter === 'filters' && typeof schema.filtersRelations !== 'undefined' ? schema.filtersRelations : listed;

    if (!isListed(list, name, schema.strict)) {
        return refuse(`relation '${name}' of '${schema.name}' is not permitted for ${parameter}`);
    }

    if (hooked && schema.deny.relations.includes(name)) {
        return refuse(`relation '${name}' of '${schema.name}' is denied by the relations hook`);
    }

    return PERMIT;
}

type Walk = { permitted: true, schema: SchemaModel } | { permitted: false, reason: string };

/**
 * Follow `segments` as relation hops from `schema`. A name without a
 * schemaMapping entry binds the schema registered under it (schemas.md,
 * Top-level options: `name`). Only the first hop may skip the relations
 * hook (`firstHopHooked: false`).
 */
export function walk(
    model: GraphModel,
    schema: SchemaModel,
    parameter: Parameter,
    segments: string[],
    firstHopHooked = true,
) : Walk {
    let current = schema;

    for (const [index, segment] of segments.entries()) {
        const declared = Object.hasOwn(current.relations, segment);
        const target = model.schemas[declared ? current.relations[segment] as string : segment];

        if (!target) {
            return refuse(`'${segment}' is no relation of '${current.name}'`);
        }

        const gate = checkRelationGate(current, parameter, segment, index > 0 || firstHopHooked);

        if (!gate.permitted) {
            return gate;
        }

        current = target;
    }

    return { permitted: true, schema: current };
}

/**
 * A leaf inside `list` (the parameter's allow-list), not denied by the
 * parameter's hook (schemas.md, Validate hooks). Without a list the
 * parameter is open to any identifier unless strict (schemas.md, Strict mode).
 */
export function checkLeaf(schema: SchemaModel, parameter: 'fields' | 'filters', name: string, list: string[] | undefined) : Verdict {
    // a key-value name is routed off at the root, so here it sits below
    // another root (relations.md, Key-value relations).
    if (schema.keyValue.includes(name)) {
        return refuse(`key-value relation '${name}' of '${schema.name}' is not at the query root`);
    }

    if (typeof list !== 'undefined' ? !list.includes(name) : schema.strict || !IDENTIFIER.test(name)) {
        return refuse(`'${name}' of '${schema.name}' is not allowed for ${parameter}`);
    }

    if (schema.deny[parameter].includes(name)) {
        return refuse(`'${name}' of '${schema.name}' is denied by the ${parameter} hook`);
    }

    return PERMIT;
}

/**
 * `<kv>.<key>` at the root (relations.md, Key-value relations): the
 * relation passes its gate, the key is identifiers, and the root hook
 * judges the full name. The bare name is no column.
 */
function checkKeyValue(root: SchemaModel, parameter: 'fields' | 'filters', segments: string[]) : Verdict {
    const [name, ...key] = segments as [string, ...string[]];

    if (key.length === 0) {
        return refuse(`the bare key-value relation '${name}' is no ${parameter} key`);
    }

    const gate = checkRelationGate(root, parameter, name);

    if (!gate.permitted) {
        return gate;
    }

    const grammar = checkIdentifiers(key);

    if (!grammar.permitted) {
        return grammar;
    }

    return root.deny[parameter].includes(segments.join('.')) ?
        refuse(`'${segments.join('.')}' is denied by the ${parameter} hook of the root`) :
        PERMIT;
}

/**
 * Is the canonical key `path` of a fields or filters input permitted?
 * Its hops are relations, its last segment the leaf judged by `allowList`.
 */
export function checkKey(
    model: GraphModel,
    parameter: 'fields' | 'filters',
    path: string,
    allowList: (schema: SchemaModel) => string[] | undefined,
    firstHopHooked = true,
) : Verdict {
    const root = rootOf(model);
    const segments = toSegments(path);

    if (!Array.isArray(segments)) {
        return segments;
    }

    if (root.keyValue.includes(segments[0] as string)) {
        return checkKeyValue(root, parameter, segments);
    }

    const owner = walk(model, root, parameter, segments.slice(0, -1), firstHopHooked);

    if (!owner.permitted) {
        return owner;
    }

    return checkLeaf(owner.schema, parameter, segments[segments.length - 1] as string, allowList(owner.schema));
}
