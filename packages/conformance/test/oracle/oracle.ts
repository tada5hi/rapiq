/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { ITSELF } from '@rapiq/core';
import type { GraphModel, Parameter, SchemaModel } from '../model/model';

/*
 * The independent schema policy oracle. Every rule is read off the
 * documentation (packages/docs/guide/{schemas,filters,relations,fields,
 * sort}.md), never off ResolutionScope: it answers whether a canonical,
 * alias-free path of a parsed query is permitted at its position, from
 * the plain model alone.
 */

export type Verdict = { permitted: true } | { permitted: false, reason: string };

type Leaf = 'fields' | 'filters' | 'sorts';

/**
 * Where an array operator interior resolves (filters.md, Array columns):
 * a registered relation binds it to the related schema, a column listed
 * in `arrays` opens an opaque element scope, any other column admits a
 * single-segment key only.
 */
type Scope = {
    kind: 'schema',
    schema: SchemaModel,
    root: boolean
} |
    { kind: 'element' } |
    { kind: 'row' };

type Resolution = { permitted: true, scope: Scope } | { permitted: false, reason: string };

const PERMIT : Verdict = { permitted: true };

function refuse(reason: string) : { permitted: false, reason: string } {
    return { permitted: false, reason };
}

/*
 * The key grammar of an element path and of a key-value key
 * (relations.md, Key-value relations; filters.md, Array columns). It is
 * restated here because @rapiq/core does not export its own
 * isPropertyNameValid / isReservedPropertyName.
 */
const IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/u;
const RESERVED = ['__proto__', 'constructor', 'prototype'];

function checkIdentifier(segment: string) : Verdict {
    if (!IDENTIFIER.test(segment)) {
        return refuse(`'${segment}' is no identifier`);
    }

    if (RESERVED.includes(segment)) {
        return refuse(`'${segment}' is a reserved name`);
    }

    return PERMIT;
}

function checkIdentifiers(segments: string[]) : Verdict {
    for (const segment of segments) {
        const verdict = checkIdentifier(segment);

        if (!verdict.permitted) {
            return verdict;
        }
    }

    return PERMIT;
}

/**
 * `allowed: []` blocks, an undeclared list permits everything unless
 * the schema is strict (schemas.md, Empty vs. absent; Strict mode).
 */
function isListed(list: string[] | undefined, name: string, strict: boolean) : boolean {
    if (typeof list === 'undefined') {
        return !strict;
    }

    return list.includes(name);
}

/**
 * The effective relations allow-list: a default entry counts as allowed,
 * and a default without `allowed` becomes the allow-list
 * (relations.md, Default includes).
 */
function relationsAllowList(schema: SchemaModel) : string[] | undefined {
    if (
        typeof schema.relationsAllowed === 'undefined' &&
        typeof schema.relationsDefault === 'undefined'
    ) {
        return undefined;
    }

    return [...(schema.relationsAllowed ?? []), ...(schema.relationsDefault ?? [])];
}

/**
 * May `parameter` traverse the relation (or key-value relation) `name`
 * of `schema`: filters use `filters.relations` when declared and fall
 * back to the relations allow-list (filters.md, Nested fields); fields,
 * sorts and includes use the relations allow-list (fields.md, sort.md,
 * relations.md); the relations hook gates every traversal, whichever
 * parameter forced it (schemas.md, Rules that apply to every hook),
 * except for a default include (`hooked: false`, see {@link CheckPathOptions}).
 */
function checkRelationGate(
    schema: SchemaModel,
    parameter: Parameter,
    name: string,
    hooked = true,
) : Verdict {
    const list = parameter === 'filters' && typeof schema.filtersRelations !== 'undefined' ?
        schema.filtersRelations :
        relationsAllowList(schema);

    if (!isListed(list, name, schema.strict)) {
        return refuse(`relation '${name}' of '${schema.name}' is not permitted for ${parameter}`);
    }

    if (hooked && schema.deny.relations.includes(name)) {
        return refuse(`relation '${name}' of '${schema.name}' is denied by the relations hook`);
    }

    return PERMIT;
}

function hop(
    model: GraphModel,
    schema: SchemaModel,
    parameter: Parameter,
    name: string,
    hooked = true,
) : { permitted: true, schema: SchemaModel } | { permitted: false, reason: string } {
    // a name without a schemaMapping entry resolves to the schema registered
    // under that name (schemas.md, Top-level options: `name` is "also used
    // to resolve nested schemas"), so it is a relation where the relations
    // allow-list lets an undeclared name through.
    const declared = Object.hasOwn(schema.relations, name);

    if (!declared && !Object.hasOwn(model.schemas, name)) {
        return refuse(`'${name}' is no relation of '${schema.name}'`);
    }

    const gate = checkRelationGate(schema, parameter, name, hooked);

    if (!gate.permitted) {
        return gate;
    }

    // moot for generated models, which map every relation to a schema of the
    // graph (filters.md gives an unregistered relation the row-scope interior).
    const target = model.schemas[declared ? schema.relations[name] as string : name];

    if (!target) {
        return refuse(`relation '${name}' of '${schema.name}' has no registered schema`);
    }

    return { permitted: true, schema: target };
}

function walk(
    model: GraphModel,
    schema: SchemaModel,
    parameter: Parameter,
    segments: string[],
    hooked = true,
) : { permitted: true, schema: SchemaModel } | { permitted: false, reason: string } {
    let current = schema;

    for (const segment of segments) {
        const next = hop(model, current, parameter, segment, hooked);

        if (!next.permitted) {
            return next;
        }

        current = next.schema;
    }

    return { permitted: true, schema: current };
}

/**
 * The effective fields allow-list: `allowed` and `default` together, and
 * either one alone when only it is declared (schemas.md, Strict mode:
 * "validated against both lists"). A default name reaches the response
 * through the implicit projection anyway, where the fields hook judges it.
 */
function fieldsAllowList(schema: SchemaModel) : string[] | undefined {
    if (
        typeof schema.allowed.fields === 'undefined' &&
        typeof schema.fieldsDefault === 'undefined'
    ) {
        return undefined;
    }

    return [...(schema.allowed.fields ?? []), ...(schema.fieldsDefault ?? [])];
}

/**
 * A leaf inside the parameter's allow-list, not denied by the parameter's
 * hook (schemas.md, Per-parameter options, Validate hooks). Without an
 * allow-list the parameter is open: any syntactically valid key passes,
 * column or not, unless the schema is strict (schemas.md, Strict mode).
 */
function checkLeaf(schema: SchemaModel, parameter: Leaf, name: string) : Verdict {
    // the root's key-value names are routed to checkKeyValue before a leaf
    // is reached, so a key-value name here sits below another root
    // (relations.md, Key-value relations: refused for every parameter).
    if (schema.keyValue.includes(name)) {
        return refuse(`key-value relation '${name}' of '${schema.name}' is not at the query root`);
    }

    const list = parameter === 'fields' ? fieldsAllowList(schema) : schema.allowed[parameter];

    if (typeof list === 'undefined') {
        if (schema.strict) {
            return refuse(`strict '${schema.name}' declares no ${parameter} allow-list`);
        }

        if (!IDENTIFIER.test(name)) {
            return refuse(`'${name}' is no identifier`);
        }
    } else if (!list.includes(name)) {
        return refuse(`'${name}' of '${schema.name}' is not allowed for ${parameter}`);
    }

    if (schema.deny[parameter].includes(name)) {
        return refuse(`'${name}' of '${schema.name}' is denied by the ${parameter} hook`);
    }

    return PERMIT;
}

/**
 * `<kv>.<key>` on the root (relations.md, Key-value relations, Gating
 * keys): the relation passes the relation rules, every key segment is a
 * non-reserved identifier, and the parent's fields / filters hook judges
 * the full name. A map has no order, and the bare name is no column.
 */
function checkKeyValue(root: SchemaModel, parameter: Leaf, segments: string[]) : Verdict {
    const [name, ...key] = segments as [string, ...string[]];

    if (parameter === 'sorts') {
        return refuse(`key-value relation '${name}' cannot be sorted`);
    }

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

    const path = segments.join('.');

    if (root.deny[parameter].includes(path)) {
        return refuse(`'${path}' is denied by the ${parameter} hook of '${root.name}'`);
    }

    return PERMIT;
}

function split(path: string) : string[] | undefined {
    // a plain split: the generated name pools contain no escaped dots.
    const segments = path.split('.');

    const malformed = segments.some((segment) => segment.length === 0 || segment === ITSELF);

    if (malformed) {
        return undefined;
    }

    return segments;
}

/**
 * A reserved name is never a key segment, on any schema and for every
 * parameter, open or not (guide/schemas.md, Reserved names): the resolver
 * refuses it as `keyInvalid`.
 */
function checkReserved(segments: string[]) : Verdict {
    const segment = segments.find((item) => RESERVED.includes(item));

    return typeof segment === 'undefined' ? PERMIT : refuse(`'${segment}' is a reserved name`);
}

function checkRelationsPath(
    model: GraphModel,
    root: SchemaModel,
    segments: string[],
    hooked: boolean,
) : Verdict {
    const [head, ...rest] = segments as [string, ...string[]];

    if (root.keyValue.includes(head)) {
        if (rest.length > 0) {
            return refuse(`no include below the key-value relation '${head}'`);
        }

        return checkRelationGate(root, 'relations', head, hooked);
    }

    // an include needs no registered schema (relations.md, Schema options:
    // an undeclared allow-list permits every name): a relation the schema
    // does not map passes its own gate and leaves an unbound level below
    // it, which has no allow-list, no hook and is never strict.
    let current : SchemaModel | undefined = root;

    for (const segment of segments) {
        if (!current) {
            const grammar = checkIdentifier(segment);

            if (!grammar.permitted) {
                return grammar;
            }

            continue;
        }

        if (current.keyValue.includes(segment)) {
            return refuse(`key-value relation '${segment}' of '${current.name}' is not at the query root`);
        }

        if (Object.hasOwn(current.relations, segment)) {
            const next = hop(model, current, 'relations', segment, hooked);

            if (!next.permitted) {
                return next;
            }

            current = next.schema;

            continue;
        }

        const grammar = checkIdentifier(segment);

        if (!grammar.permitted) {
            return grammar;
        }

        const gate = checkRelationGate(current, 'relations', segment, hooked);

        if (!gate.permitted) {
            return gate;
        }

        current = undefined;
    }

    return PERMIT;
}

export type CheckPathOptions = {
    /**
     * The include was added by the root schema's `relations.default`, not
     * requested by the client. Defaults are server-authored and bypass the
     * relations `validate` / `validateMany` hooks (relations.md, Default
     * includes), so with `parameter: 'relations'` the relations hook (the
     * model's `deny.relations`) is not consulted; the allow-list and every
     * other rule still apply. Leave it unset when a client filter, field or
     * sort also traverses the relation: that traversal is judged by the hook,
     * and a refusal prunes the default include with it.
     *
     * With `parameter: 'fields'` it marks a name of the implicit projection
     * below a root default include the client's fields input does not
     * traverse: the schema expands the related schema's fields into the
     * projection of that include (relations.md, Default includes: "the
     * related schema's field defaults are projected"), so the first hop
     * skips the relations hook as the include did. The fields hook and
     * every allow-list still apply. Filters and sorts keys are always
     * client-named, so it changes nothing for them.
     */
    defaulted?: boolean,
};

/**
 * Is the canonical (alias-free) `path` permitted for `parameter`? For
 * `relations` it is an include path, every hop judged in its own schema;
 * otherwise it is a key whose last segment is the leaf.
 */
export function checkPath(
    model: GraphModel,
    parameter: Parameter,
    path: string,
    options: CheckPathOptions = {},
) : Verdict {
    const root = model.schemas[model.root];

    if (!root) {
        return refuse(`the root schema '${model.root}' is missing`);
    }

    const segments = split(path);

    if (!segments) {
        return refuse(`'${path}' is no valid key path`);
    }

    const reserved = checkReserved(segments);

    if (!reserved.permitted) {
        return reserved;
    }

    if (parameter === 'relations') {
        return checkRelationsPath(model, root, segments, !options.defaulted);
    }

    if (root.keyValue.includes(segments[0] as string)) {
        return checkKeyValue(root, parameter, segments);
    }

    const hops = segments.slice(0, -1);
    let owner : ReturnType<typeof walk>;

    if (parameter === 'fields' && options.defaulted && hops.length > 0) {
        const first = walk(model, root, parameter, hops.slice(0, 1), false);

        owner = first.permitted ?
            walk(model, first.schema, parameter, hops.slice(1)) :
            first;
    } else {
        owner = walk(model, root, parameter, hops);
    }

    if (!owner.permitted) {
        return owner;
    }

    const leaf = checkLeaf(owner.schema, parameter, segments[segments.length - 1] as string);

    if (!leaf.permitted || parameter !== 'filters') {
        return leaf;
    }

    return checkRootFilters(root, segments);
}

/**
 * The root schema's filters hook judges every leaf under its full path
 * from the query root, a leaf a related schema owns too (filters.md,
 * Schema options): `realm.secret`, wherever the client spelled it.
 */
function checkRootFilters(root: SchemaModel, segments: string[]) : Verdict {
    const path = segments.filter((segment) => segment !== ITSELF).join('.');

    if (path && root.deny.filters.includes(path)) {
        return refuse(`'${path}' is denied by the filters hook of the root '${root.name}'`);
    }

    return PERMIT;
}

/**
 * One array operator target, relative to the scope it sits in.
 */
function resolveTarget(model: GraphModel, scope: Scope, target: string) : Resolution {
    if (target === ITSELF) {
        return { permitted: true, scope };
    }

    if (scope.kind === 'element') {
        const verdict = checkIdentifiers(target.split('.'));

        return verdict.permitted ? { permitted: true, scope } : verdict;
    }

    if (scope.kind === 'row') {
        return refuse(`'${target}' is a nested array target on a column of an unknown row`);
    }

    const segments = split(target);

    if (!segments) {
        return refuse(`'${target}' is no valid key path`);
    }

    const reserved = checkReserved(segments);

    if (!reserved.permitted) {
        return reserved;
    }

    if (scope.root && scope.schema.keyValue.includes(segments[0] as string)) {
        return refuse(`key-value relation '${segments[0]}' is no array target`);
    }

    const owner = walk(model, scope.schema, 'filters', segments.slice(0, -1));

    if (!owner.permitted) {
        return owner;
    }

    const { schema } = owner;
    const name = segments[segments.length - 1] as string;

    if (Object.hasOwn(schema.relations, name)) {
        const next = hop(model, schema, 'filters', name);

        if (!next.permitted) {
            return next;
        }

        if (schema.deny.filters.includes(name)) {
            return refuse(`'${name}' of '${schema.name}' is denied by the filters hook`);
        }

        return {
            permitted: true,
            scope: {
                kind: 'schema',
                schema: next.schema,
                root: false,
            },
        };
    }

    // a non-relation target: undeclared `arrays` permits any of them unless
    // strict (filters.md, Array columns); the filters leaf rule still applies.
    if (typeof schema.arrays !== 'undefined') {
        if (!schema.arrays.includes(name)) {
            return refuse(`'${name}' of '${schema.name}' is not listed in filters.arrays`);
        }
    } else if (schema.strict) {
        return refuse(`strict '${schema.name}' declares no filters.arrays`);
    }

    const leaf = checkLeaf(schema, 'filters', name);

    if (!leaf.permitted) {
        return leaf;
    }

    return {
        permitted: true,
        scope: typeof schema.arrays === 'undefined' ? { kind: 'row' } : { kind: 'element' },
    };
}

function resolveTargets(model: GraphModel, target: string | string[]) : Resolution {
    const chain = Array.isArray(target) ? target : [target];
    const root = model.schemas[model.root];

    if (!root) {
        return refuse(`the root schema '${model.root}' is missing`);
    }

    if (chain.length === 0 || chain[0] === ITSELF) {
        return refuse('an array operator needs a target outside an interior');
    }

    let scope : Scope = {
        kind: 'schema',
        schema: root,
        root: true,
    };
    const path : string[] = [];

    for (const element of chain) {
        const next = resolveTarget(model, scope, element);

        if (!next.permitted) {
            return next;
        }

        path.push(...element.split('.'));

        const verdict = checkRootFilters(root, path);

        if (!verdict.permitted) {
            return verdict;
        }

        scope = next.scope;
    }

    return { permitted: true, scope };
}

/**
 * Is the target of an array operator (`elemMatch`, `size`, `all`)
 * permitted? A string is one top-level target, possibly dotted through
 * relations. An array is a chain of nested targets, outermost first,
 * each relative to the interior of the one before (`ITSELF` stays in
 * its scope).
 */
export function checkArrayTarget(model: GraphModel, path: string | string[]) : Verdict {
    const resolution = resolveTargets(model, path);

    return resolution.permitted ? PERMIT : resolution;
}

/**
 * Is the key `interior` permitted inside the interior of `target`
 * (same encoding as {@link checkArrayTarget})?
 */
export function checkInteriorPath(
    model: GraphModel,
    target: string | string[],
    interior: string,
) : Verdict {
    const resolution = resolveTargets(model, target);

    if (!resolution.permitted) {
        return resolution;
    }

    const chain = Array.isArray(target) ? target : [target];
    const absolute = [...chain, interior].flatMap((segment) => segment.split('.'));
    const root = checkRootFilters(model.schemas[model.root] as SchemaModel, absolute);

    if (!root.permitted) {
        return root;
    }

    if (interior === ITSELF) {
        return PERMIT;
    }

    const { scope } = resolution;

    if (scope.kind === 'element') {
        return checkIdentifiers(interior.split('.'));
    }

    if (scope.kind === 'row') {
        const segments = interior.split('.');

        if (segments.length > 1) {
            return refuse(`'${interior}' would join on from a column of an unknown row`);
        }

        return checkIdentifier(interior);
    }

    const segments = split(interior);

    if (!segments) {
        return refuse(`'${interior}' is no valid key path`);
    }

    const reserved = checkReserved(segments);

    if (!reserved.permitted) {
        return reserved;
    }

    // a relation target is never the query root, so no key-value relation
    // is reachable from its interior.
    const owner = walk(model, scope.schema, 'filters', segments.slice(0, -1));

    if (!owner.permitted) {
        return owner;
    }

    return checkLeaf(owner.schema, 'filters', segments[segments.length - 1] as string);
}
