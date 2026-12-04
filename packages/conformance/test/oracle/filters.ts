/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '@rapiq/core';
import { ITSELF } from '@rapiq/core';
import type { GraphModel, SchemaModel } from '../model/types';
import { rootOf } from '../model/types';
import { collectFilterPaths } from '../support/collect';
import type { Verdict } from './core';
import {
    PERMIT,
    checkIdentifiers,
    checkKey,
    checkLeaf,
    refuse,
    toSegments,
    walk,
} from './core';

/**
 * Where an array operator interior resolves (filters.md, Array columns):
 * a relation binds the related schema, a column listed in `arrays` opens
 * an opaque element, any other column a single-segment row.
 */
type Scope = {
    kind: 'schema', 
    schema: SchemaModel, 
    root: boolean 
} | { kind: 'element' } | { kind: 'row' };

type Resolution = { permitted: true, scope: Scope } | { permitted: false, reason: string };

/**
 * The root's filters hook judges every leaf under its full path from the
 * query root (filters.md, Schema options): `owner.secret`, however the
 * client spelled it.
 */
function checkRootHook(model: GraphModel, segments: string[]) : Verdict {
    const path = segments.filter((segment) => segment !== ITSELF).join('.');

    return path && rootOf(model).deny.filters.includes(path) ?
        refuse(`'${path}' is denied by the filters hook of the root`) :
        PERMIT;
}

/** A top-level filter key. */
export function checkFilterKey(model: GraphModel, path: string) : Verdict {
    const verdict = checkKey(model, 'filters', path, (schema) => schema.allowed.filters);

    return verdict.permitted ? checkRootHook(model, path.split('.')) : verdict;
}

/** One array operator target, relative to the scope it sits in. */
function resolveTarget(model: GraphModel, scope: Scope, target: string) : Resolution {
    if (target === ITSELF) {
        return { permitted: true, scope };
    }

    if (scope.kind !== 'schema') {
        if (scope.kind === 'row') {
            return refuse(`'${target}' is a nested target on a column of an unknown row`);
        }

        const verdict = checkIdentifiers(target.split('.'));

        return verdict.permitted ? { permitted: true, scope } : verdict;
    }

    const segments = toSegments(target);

    if (!Array.isArray(segments)) {
        return segments;
    }

    const name = segments[segments.length - 1] as string;

    if (scope.root && scope.schema.keyValue.includes(segments[0] as string)) {
        return refuse(`key-value relation '${segments[0]}' is no array target`);
    }

    const owner = walk(model, scope.schema, 'filters', segments.slice(0, -1));

    if (!owner.permitted) {
        return owner;
    }

    const { schema } = owner;

    if (Object.hasOwn(schema.relations, name)) {
        const next = walk(model, schema, 'filters', [name]);

        if (!next.permitted) {
            return next;
        }

        return schema.deny.filters.includes(name) ?
            refuse(`'${name}' of '${schema.name}' is denied by the filters hook`) :
            {
                permitted: true,
                scope: {
                    kind: 'schema', 
                    schema: next.schema, 
                    root: false, 
                }, 
            };
    }

    // a column target: listed in `arrays`, or any column while `arrays` is
    // undeclared and the schema not strict; the filters leaf rule applies.
    if (typeof schema.arrays !== 'undefined' ? !schema.arrays.includes(name) : schema.strict) {
        return refuse(`'${name}' of '${schema.name}' is no permitted array column`);
    }

    const leaf = checkLeaf(schema, 'filters', name, schema.allowed.filters);

    if (!leaf.permitted) {
        return leaf;
    }

    return { permitted: true, scope: typeof schema.arrays === 'undefined' ? { kind: 'row' } : { kind: 'element' } };
}

/** The scope of the innermost interior of a chain of targets, outermost first. */
function resolveTargets(model: GraphModel, chain: string[]) : Resolution {
    if (chain.length === 0 || chain[0] === ITSELF) {
        return refuse('an array operator needs a target outside an interior');
    }

    let scope : Scope = {
        kind: 'schema', 
        schema: rootOf(model), 
        root: true, 
    };
    const path : string[] = [];

    for (const target of chain) {
        const next = resolveTarget(model, scope, target);

        if (!next.permitted) {
            return next;
        }

        path.push(...target.split('.'));

        const hook = checkRootHook(model, path);

        if (!hook.permitted) {
            return hook;
        }

        scope = next.scope;
    }

    return { permitted: true, scope };
}

/**
 * Is the innermost target of an array operator chain (`elemMatch`,
 * `size`) permitted? Each target is relative to the interior before it.
 */
export function checkArrayTarget(model: GraphModel, chain: string[]) : Verdict {
    const resolution = resolveTargets(model, chain);

    return resolution.permitted ? PERMIT : resolution;
}

/** Is the key `interior` permitted inside the interior of the target chain? */
export function checkInteriorPath(model: GraphModel, chain: string[], interior: string) : Verdict {
    const resolution = resolveTargets(model, chain);

    if (!resolution.permitted) {
        return resolution;
    }

    const hook = checkRootHook(model, [...chain, interior].flatMap((segment) => segment.split('.')));

    if (!hook.permitted || interior === ITSELF) {
        return hook;
    }

    const { scope } = resolution;

    if (scope.kind !== 'schema') {
        if (scope.kind === 'row' && interior.includes('.')) {
            return refuse(`'${interior}' would join on from a column of an unknown row`);
        }

        return checkIdentifiers(interior.split('.'));
    }

    const segments = toSegments(interior);

    if (!Array.isArray(segments)) {
        return segments;
    }

    // a relation target is never the query root: no key-value relation here.
    const owner = walk(model, scope.schema, 'filters', segments.slice(0, -1));

    return owner.permitted ?
        checkLeaf(owner.schema, 'filters', segments[segments.length - 1] as string, owner.schema.allowed.filters) :
        owner;
}

/** Every filter key or array target of a parsed tree the oracle refuses, with the reason. */
export function refusedFilterKeys(model: GraphModel, filters: ICondition) : string[] {
    const failures : string[] = [];

    for (const {
        path, 
        targets, 
        array, 
    } of collectFilterPaths(filters)) {
        let verdict = targets.length > 0 ? checkInteriorPath(model, targets, path) : checkFilterKey(model, path);

        if (array) {
            verdict = checkArrayTarget(model, [...targets, path]);
        }

        if (!verdict.permitted) {
            failures.push(`'${path}' in [${targets.join(', ')}]: ${verdict.reason}`);
        }
    }

    return failures;
}
