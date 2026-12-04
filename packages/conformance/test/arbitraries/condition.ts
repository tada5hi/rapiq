/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc } from '@fast-check/vitest';
import { ITSELF } from '@rapiq/core';
import type { GraphModel, SchemaModel } from '../model/model';
import { checkArrayTarget, checkInteriorPath, checkPath } from '../oracle/oracle';
import type { AbstractCondition, LeafOperator } from '../support/render';
import { COLUMN_POOL, KEY_VALUE_POOL, RELATION_POOL } from '../model/arbitrary';

export type { AbstractCondition } from '../support/render';

const MAX_DEPTH = 3;

const RESERVED = ['__proto__', 'constructor'];
const UNKNOWN = 'unknown';

/**
 * Where a generated condition sits: the elemMatch target chain that
 * leads to it, and the scope it resolves in, read off the bare graph
 * (no policy). The scope only steers which names are proposed; the
 * verdict on them is the oracle's.
 */
type Context = {
    targets: string[],
    scope: {
        kind: 'schema', 
        schema: SchemaModel, 
        root: boolean 
    } | { kind: 'element' },
};

function unique(input: string[]) : string[] {
    return [...new Set(input)];
}

function aliases(schema: SchemaModel | undefined) : string[] {
    return schema ? Object.keys(schema.mapping.filters) : [];
}

/**
 * A target as the parser reads it: mapped through the filters mapping of
 * the scope it sits in, once.
 */
function canonicalTarget(context: Context, target: string) : string {
    if (context.scope.kind === 'element') {
        return target;
    }

    const { mapping } = context.scope.schema;

    return Object.hasOwn(mapping.filters, target) ? mapping.filters[target] as string : target;
}

/**
 * The scope an array operator target opens, ignoring every gate: a
 * relation binds its schema, anything else is an element. The targets
 * are recorded canonical, as the oracle judges them.
 */
function descend(model: GraphModel, context: Context, target: string) : Context {
    const mapped = canonicalTarget(context, target);
    const targets = [...context.targets, mapped];

    if (target === ITSELF) {
        return { targets, scope: context.scope };
    }

    if (context.scope.kind === 'element') {
        return { targets, scope: context.scope };
    }

    let { schema } : { schema: SchemaModel | undefined } = context.scope;

    for (const segment of mapped.split('.')) {
        const next : string | undefined = schema && Object.hasOwn(schema.relations, segment) ?
            schema.relations[segment] :
            undefined;

        schema = next ? model.schemas[next] : undefined;
    }

    if (!schema) {
        return { targets, scope: { kind: 'element' } };
    }

    return {
        targets,
        scope: {
            kind: 'schema', 
            schema, 
            root: false, 
        }, 
    };
}

/**
 * Field names proposed at `context`: every column of the pool (absent
 * ones are unknown columns), relation hops through every relation name
 * (declared or not, allowed or not), mapping aliases, reserved names,
 * key-value keys at the root (dotted, reserved, the bare name), and
 * the element ITSELF inside an interior.
 */
function fieldCandidates(model: GraphModel, context: Context) : string[] {
    const output : string[] = [];

    if (context.targets.length > 0) {
        output.push(ITSELF);
    }

    const { scope } = context;

    if (scope.kind === 'element') {
        output.push('id', 'name', 'meta.kind', 'owner.name', ...RESERVED, `meta.${RESERVED[0]}`);

        return output;
    }

    const { schema } = scope;

    output.push(...COLUMN_POOL, UNKNOWN, ...RESERVED, ...aliases(schema));

    for (const relation of RELATION_POOL) {
        const related = Object.hasOwn(schema.relations, relation) ?
            model.schemas[schema.relations[relation] as string] :
            undefined;

        for (const leaf of ['id', 'name', 'secret', UNKNOWN, ...RESERVED, ...aliases(related)]) {
            output.push(`${relation}.${leaf}`);
        }

        for (const nested of RELATION_POOL) {
            output.push(`${relation}.${nested}.name`);
        }
    }

    if (scope.root) {
        for (const relation of KEY_VALUE_POOL) {
            output.push(
                relation,
                `${relation}.theme`,
                `${relation}.app.theme`,
                ...RESERVED.map((name) => `${relation}.${name}`),
                `${relation}.app.${RESERVED[0]}`,
            );
        }
    }

    return unique(output);
}

/**
 * Array operator targets proposed at `context`: columns, relations,
 * dotted relation targets, aliases, key-value names at the root and
 * the element ITSELF inside an interior.
 */
function targetCandidates(context: Context) : string[] {
    const output : string[] = [];

    if (context.targets.length > 0) {
        output.push(ITSELF);
    }

    const { scope } = context;

    if (scope.kind === 'element') {
        output.push('tags', 'meta.list', ...RESERVED);

        return output;
    }

    output.push(...COLUMN_POOL, UNKNOWN, ...RELATION_POOL, ...aliases(scope.schema), RESERVED[0] as string);

    for (const relation of RELATION_POOL) {
        output.push(`${relation}.tags`);

        for (const nested of RELATION_POOL) {
            output.push(`${relation}.${nested}`);
        }
    }

    if (scope.root) {
        output.push(...KEY_VALUE_POOL);
    }

    return unique(output);
}

/**
 * Prefer names the oracle permits, so a passing run parses real
 * conditions, and keep proposing all the others. The columns the oracle
 * refuses here get their own share: a parser that judges a name against
 * the wrong schema accepts exactly those.
 */
function biased(all: string[], permitted: string[]) : fc.Arbitrary<string> {
    if (permitted.length === 0) {
        return fc.constantFrom(...all);
    }

    const refused = all.filter((name) => COLUMN_POOL.includes(name) && !permitted.includes(name));
    const branches : fc.WeightedArbitrary<string>[] = [
        { arbitrary: fc.constantFrom(...permitted), weight: 5 },
        { arbitrary: fc.constantFrom(...all), weight: 1 },
    ];

    if (refused.length > 0) {
        branches.push({ arbitrary: fc.constantFrom(...refused), weight: 1 });
    }

    return fc.oneof(...branches);
}

function fieldArbitrary(model: GraphModel, context: Context) : fc.Arbitrary<string> {
    const all = fieldCandidates(model, context);
    const permitted = all.filter((path) => (context.targets.length > 0 ?
        checkInteriorPath(model, context.targets, path) :
        checkPath(model, 'filters', path)).permitted);

    return biased(all, permitted);
}

function targetArbitrary(model: GraphModel, context: Context) : fc.Arbitrary<string> {
    const all = targetCandidates(context);
    const permitted = all.filter((target) => checkArrayTarget(
        model,
        [...context.targets, canonicalTarget(context, target)],
    ).permitted);
    const declared = context.scope.kind === 'schema' ? aliases(context.scope.schema) : [];

    if (declared.length === 0) {
        return biased(all, permitted);
    }

    // an alias gets its own share: an array operator's interior is where a
    // target mapped once too often binds the wrong schema.
    return fc.oneof(
        { arbitrary: biased(all, permitted), weight: 3 },
        { arbitrary: fc.constantFrom(...declared), weight: 1 },
    );
}

const VALUE = fc.constantFrom('a', '1');

function leaf(model: GraphModel, context: Context) : fc.Arbitrary<AbstractCondition> {
    return fc.record({
        op: fc.constantFrom<LeafOperator>('eq', 'ne', 'in', 'gt', 'null'),
        field: fieldArbitrary(model, context),
        scalar: VALUE,
        list: fc.uniqueArray(fc.constantFrom('a', '1', 'b'), { minLength: 1, maxLength: 2 }),
    }).map(({
        op,
        field,
        scalar,
        list,
    }) : AbstractCondition => ({
        kind: 'leaf',
        op,
        field,
        value: op === 'in' ? list : scalar,
    }));
}

function size(model: GraphModel, context: Context) : fc.Arbitrary<AbstractCondition> {
    return fc.record({
        field: targetArbitrary(model, context),
        value: fc.integer({ min: 0, max: 3 }),
    }).map(({ field, value }) : AbstractCondition => ({
        kind: 'size', 
        field, 
        value, 
    }));
}

function node(model: GraphModel, context: Context, depth: number) : fc.Arbitrary<AbstractCondition> {
    if (depth <= 0) {
        return fc.oneof(
            { arbitrary: leaf(model, context), weight: 4 },
            { arbitrary: size(model, context), weight: 1 },
        );
    }

    const child = node(model, context, depth - 1);

    return fc.oneof(
        { arbitrary: leaf(model, context), weight: 4 },
        { arbitrary: size(model, context), weight: 1 },
        {
            arbitrary: fc.record({
                kind: fc.constantFrom<'and' | 'or'>('and', 'or'),
                children: fc.array(child, { minLength: 1, maxLength: 3 }),
            }),
            weight: 2,
        },
        {
            arbitrary: child.map((value) : AbstractCondition => ({ kind: 'not', child: value })),
            weight: 1,
        },
        {
            arbitrary: targetArbitrary(model, context).chain((field) => node(
                model,
                descend(model, context, field),
                depth - 1,
            ).map((value) : AbstractCondition => ({
                kind: 'elemMatch', 
                field, 
                child: value, 
            }))),
            weight: 2,
        },
    );
}

/**
 * A filter tree over `model` (nesting depth <= 3), its names drawn from
 * permitted and forbidden paths alike.
 */
export function condition(model: GraphModel) : fc.Arbitrary<AbstractCondition> {
    const root = model.schemas[model.root] as SchemaModel;

    return node(model, {
        targets: [],
        scope: {
            kind: 'schema', 
            schema: root, 
            root: true, 
        }, 
    }, MAX_DEPTH);
}
