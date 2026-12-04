/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc } from '@fast-check/vitest';
import { ITSELF } from '@rapiq/core';
import {
    COLUMN_POOL,
    KEY_VALUE_POOL,
    RELATION_POOL,
    UNKNOWN,
} from '../model/arbitrary';
import type { GraphModel, SchemaModel } from '../model/types';
import { rootOf } from '../model/types';
import { RESERVED_NAMES } from '../oracle/core';
import { checkArrayTarget, checkFilterKey, checkInteriorPath } from '../oracle/filters';

export type LeafOperator = 'eq' | 'ne' | 'in' | 'gt' | 'null';

export type Leaf = {
    kind: 'leaf', 
    op: LeafOperator, 
    field: string, 
    value: string[] 
};

/**
 * A dialect-neutral filter tree; each dialect renders it in its own
 * spelling (support/dialects), so the same tree reaches every parser.
 * A leaf carries one value, `in` one or more.
 */
export type AbstractCondition = Leaf |
    { kind: 'and' | 'or', children: AbstractCondition[] } |
    { kind: 'not', child: AbstractCondition } |
    {
        kind: 'elemMatch', 
        field: string, 
        child: AbstractCondition 
    } |
    {
        kind: 'size', 
        field: string, 
        value: number 
    };

/**
 * Where a generated condition sits: its elemMatch target chain
 * (canonical, as the oracle judges it) and the schema it resolves in
 * (undefined: an element), read off the bare graph. The scope only
 * steers which names are proposed; the verdict is the oracle's.
 */
type Context = {
    targets: string[], 
    schema: SchemaModel | undefined, 
    root: boolean 
};

function aliases(schema: SchemaModel | undefined) : string[] {
    return schema ? Object.keys(schema.mapping.filters) : [];
}

/** The scope an array operator target opens, ignoring every gate. */
function descend(model: GraphModel, context: Context, target: string) : Context {
    const { schema } = context;
    const mapped = schema && Object.hasOwn(schema.mapping.filters, target) ? schema.mapping.filters[target] as string : target;
    const targets = [...context.targets, mapped];

    if (target === ITSELF || !schema) {
        return {
            ...context, 
            targets, 
            root: false, 
        };
    }

    let next : SchemaModel | undefined = schema;

    for (const segment of mapped.split('.')) {
        next = next && Object.hasOwn(next.relations, segment) ? model.schemas[next.relations[segment] as string] : undefined;
    }

    return {
        targets, 
        schema: next, 
        root: false, 
    };
}

/**
 * Field names proposed at `context`: every pool column (absent ones are
 * unknown), relation hops (declared or not), aliases, reserved names,
 * key-value keys at the root and ITSELF inside an interior.
 */
function fieldCandidates(model: GraphModel, {
    targets, 
    schema, 
    root, 
} : Context) : string[] {
    const output = targets.length > 0 ? [ITSELF] : [];

    if (!schema) {
        return [...output, 'id', 'name', 'meta.kind', 'owner.name', ...RESERVED_NAMES, `meta.${RESERVED_NAMES[0]}`];
    }

    output.push(...COLUMN_POOL, UNKNOWN, ...RESERVED_NAMES, ...aliases(schema));

    for (const relation of RELATION_POOL) {
        const related = Object.hasOwn(schema.relations, relation) ? model.schemas[schema.relations[relation] as string] : undefined;

        for (const leaf of ['id', 'name', 'secret', UNKNOWN, ...RESERVED_NAMES, ...aliases(related)]) {
            output.push(`${relation}.${leaf}`);
        }

        output.push(...RELATION_POOL.map((nested) => `${relation}.${nested}.name`));
    }

    if (root) {
        for (const relation of KEY_VALUE_POOL) {
            output.push(relation, `${relation}.theme`, `${relation}.app.theme`, `${relation}.${RESERVED_NAMES[0]}`);
        }
    }

    return [...new Set(output)];
}

/** Array operator targets proposed at `context`. */
function targetCandidates({
    targets, 
    schema, 
    root, 
} : Context) : string[] {
    const output = targets.length > 0 ? [ITSELF] : [];

    if (!schema) {
        return [...output, 'tags', 'meta.list', ...RESERVED_NAMES];
    }

    output.push(...COLUMN_POOL, UNKNOWN, ...RELATION_POOL, ...aliases(schema), RESERVED_NAMES[0] as string);

    for (const relation of RELATION_POOL) {
        output.push(`${relation}.tags`, ...RELATION_POOL.map((nested) => `${relation}.${nested}`));
    }

    return [...new Set([...output, ...(root ? KEY_VALUE_POOL : [])])];
}

/**
 * Prefer names the oracle permits, so a passing run parses real
 * conditions, and keep proposing all others; the pool columns the oracle
 * refuses here get their own share, as a parser judging a name against
 * the wrong schema accepts exactly those.
 */
function biased(all: string[], permitted: (name: string) => boolean) : fc.Arbitrary<string> {
    const good = all.filter(permitted);
    const refused = all.filter((name) => COLUMN_POOL.includes(name) && !good.includes(name));

    if (good.length === 0) {
        return fc.constantFrom(...all);
    }

    return fc.oneof(
        { arbitrary: fc.constantFrom(...good), weight: 5 },
        { arbitrary: fc.constantFrom(...all), weight: 1 },
        ...(refused.length > 0 ? [{ arbitrary: fc.constantFrom(...refused), weight: 1 }] : []),
    );
}

function field(model: GraphModel, context: Context) : fc.Arbitrary<string> {
    return biased(fieldCandidates(model, context), (path) => (context.targets.length > 0 ?
        checkInteriorPath(model, context.targets, path) :
        checkFilterKey(model, path)).permitted);
}

/** A target; an alias gets its own share, as a target mapped too often binds the wrong schema. */
function target(model: GraphModel, context: Context) : fc.Arbitrary<string> {
    const all = biased(targetCandidates(context), (name) => checkArrayTarget(model, descend(model, context, name).targets).permitted);
    const declared = aliases(context.schema);

    return declared.length === 0 ? all : fc.oneof({ arbitrary: all, weight: 3 }, { arbitrary: fc.constantFrom(...declared), weight: 1 });
}

function leaf(model: GraphModel, context: Context) : fc.Arbitrary<AbstractCondition> {
    return fc.record({
        kind: fc.constant('leaf' as const),
        op: fc.constantFrom<LeafOperator>('eq', 'ne', 'in', 'gt', 'null'),
        field: field(model, context),
        value: fc.uniqueArray(fc.constantFrom('a', '1', 'b'), { minLength: 1, maxLength: 2 }),
    }).map((item) => (item.op === 'in' ? item : { ...item, value: item.value.slice(0, 1) }));
}

function node(model: GraphModel, context: Context, depth: number) : fc.Arbitrary<AbstractCondition> {
    const leaves : fc.WeightedArbitrary<AbstractCondition>[] = [
        { arbitrary: leaf(model, context), weight: 4 },
        {
            arbitrary: fc.record({
                kind: fc.constant('size' as const), 
                field: target(model, context), 
                value: fc.integer({ min: 0, max: 3 }), 
            }),
            weight: 1,
        },
    ];

    if (depth <= 0) {
        return fc.oneof(...leaves);
    }

    const child = node(model, context, depth - 1);

    return fc.oneof(
        ...leaves,
        {
            arbitrary: fc.record({ kind: fc.constantFrom<'and' | 'or'>('and', 'or'), children: fc.array(child, { minLength: 1, maxLength: 3 }) }),
            weight: 2,
        },
        { arbitrary: child.map((value) : AbstractCondition => ({ kind: 'not', child: value })), weight: 1 },
        {
            arbitrary: target(model, context).chain((name) => node(model, descend(model, context, name), depth - 1)
                .map((value) : AbstractCondition => ({
                    kind: 'elemMatch', 
                    field: name, 
                    child: value, 
                }))),
            weight: 2,
        },
    );
}

/** A filter tree over `model` (nesting depth <= 3), its names drawn from permitted and refused paths alike. */
export function condition(model: GraphModel) : fc.Arbitrary<AbstractCondition> {
    return node(model, {
        targets: [], 
        schema: rootOf(model), 
        root: true, 
    }, 3);
}
