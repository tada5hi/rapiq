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

/** The segment grammar of a key below a wildcard prefix (schemas.md, Wildcard entries: Free-form grammar). */
export const FREE_FORM_SEGMENT = /^[A-Za-z0-9_](?:[A-Za-z0-9_:-]*[A-Za-z0-9_])?$/u;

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

/**
 * A declared list permits its names, `[]` none. Without one a relation is
 * permitted only when the schema declares it (`schemaMapping`) or a
 * filters allow-list entry names a path through it (`pathListed`), never
 * when the schema is strict (filters.md, Nested fields).
 */
function isListed(schema: SchemaModel, list: string[] | undefined, name: string, pathListed: boolean) : boolean {
    if (typeof list === 'undefined') {
        return !schema.strict && (Object.hasOwn(schema.relations, name) || pathListed);
    }

    return list.includes(name);
}

/**
 * May `parameter` traverse relation `name` of `schema`? Filters use
 * `filters.relations` when declared (filters.md, Nested fields), else the
 * relations allow-list, where a default counts as allowed (relations.md,
 * Default includes). The relations hook gates every traversal (schemas.md,
 * Rules that apply to every hook) unless `hooked` is false.
 */
export function checkRelationGate(
    schema: SchemaModel,
    parameter: Parameter,
    name: string,
    hooked = true,
    pathListed = false,
) : Verdict {
    const listed = typeof schema.relationsAllowed === 'undefined' && typeof schema.relationsDefault === 'undefined' ?
        undefined :
        [...(schema.relationsAllowed ?? []), ...(schema.relationsDefault ?? [])];
    const list = parameter === 'filters' && typeof schema.filtersRelations !== 'undefined' ? schema.filtersRelations : listed;

    if (!isListed(schema, list, name, pathListed)) {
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
    const visited : SchemaModel[] = [];

    for (const [index, segment] of segments.entries()) {
        const declared = Object.hasOwn(current.relations, segment);
        const target = model.schemas[declared ? current.relations[segment] as string : segment];

        if (!target) {
            return refuse(`'${segment}' is no relation of '${current.name}'`);
        }

        visited.push(current);

        // a filters allow-list entry of this schema, or of one a hop left,
        // naming a path through the hop, relative to its own record.
        const pathListed = parameter === 'filters' && visited.some((owner, depth) => {
            const prefix = `${segments.slice(depth, index + 1).join('.')}.`;

            return (owner.allowed.filters ?? []).some((entry) => !entry.endsWith('.*') && entry.startsWith(prefix));
        });

        const gate = checkRelationGate(current, parameter, segment, index > 0 || firstHopHooked, pathListed);

        if (!gate.permitted) {
            return gate;
        }

        current = target;
    }

    return { permitted: true, schema: current };
}

/** Not denied by the parameter's hook, which judges `name` relative to `schema` (schemas.md, Validate hooks). */
function checkHook(schema: SchemaModel, parameter: 'fields' | 'filters', name: string) : Verdict {
    return schema.deny[parameter].includes(name) ?
        refuse(`'${name}' of '${schema.name}' is denied by the ${parameter} hook`) :
        PERMIT;
}

/**
 * A leaf inside `list` (the parameter's allow-list), not denied by the
 * parameter's hook (schemas.md, Validate hooks). Without a list the
 * parameter is open to any identifier unless strict (schemas.md, Strict mode).
 */
export function checkLeaf(schema: SchemaModel, parameter: 'fields' | 'filters', name: string, list: string[] | undefined) : Verdict {
    if (typeof list !== 'undefined' ? !list.includes(name) : schema.strict || !IDENTIFIER.test(name)) {
        return refuse(`'${name}' of '${schema.name}' is not allowed for ${parameter}`);
    }

    return checkHook(schema, parameter, name);
}

/**
 * Is `segments`, relative to `schema`, permitted? Its hops are relations
 * up to the leaf, or up to the prefix of a wildcard entry in the
 * allow-list of the schema reached (schemas.md, Wildcard entries):
 * everything after the prefix is one free-form key, never a relation
 * path, judged by the hook under its full name. The bare prefix is a
 * whole-prefix read in fields only, judged under its entry (fields.md,
 * Wildcards).
 */
export function checkPath(
    model: GraphModel,
    schema: SchemaModel,
    parameter: 'fields' | 'filters',
    segments: string[],
    allowList: (schema: SchemaModel) => string[] | undefined,
    firstHopHooked = true,
) : Verdict {
    let current = schema;

    for (const [index, segment] of segments.entries()) {
        const list = allowList(current);
        const wildcard = `${segment}.*`;
        const rest = segments.slice(index + 1);

        if (list?.includes(wildcard)) {
            if (rest.length === 0) {
                return parameter === 'fields' ? checkHook(current, parameter, wildcard) : refuse(`'${segment}' is a wildcard prefix`);
            }

            const freeForm = rest.every((part) => FREE_FORM_SEGMENT.test(part));

            return freeForm ?
                checkHook(current, parameter, [segment, ...rest].join('.')) :
                refuse(`'${rest.join('.')}' is no free-form key`);
        }

        if (rest.length === 0) {
            return checkLeaf(current, parameter, segment, list);
        }

        const next = walk(model, current, parameter, [segment], index > 0 || firstHopHooked);

        if (!next.permitted) {
            return next;
        }

        current = next.schema;
    }

    return refuse('an empty key');
}

/** Is the canonical key `path` of a fields or filters input, relative to the root, permitted? */
export function checkKey(
    model: GraphModel,
    parameter: 'fields' | 'filters',
    path: string,
    allowList: (schema: SchemaModel) => string[] | undefined,
    firstHopHooked = true,
) : Verdict {
    const segments = toSegments(path);

    return Array.isArray(segments) ?
        checkPath(model, rootOf(model), parameter, segments, allowList, firstHopHooked) :
        segments;
}
