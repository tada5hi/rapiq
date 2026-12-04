/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { Scalar } from '@rapiq/core';
import { ITSELF } from '@rapiq/core';
import { parseFilterScalar } from '@rapiq/parser-simple';

export type LeafOperator = 'eq' | 'ne' | 'in' | 'gt' | 'null';

/**
 * A dialect-neutral filter tree. Every renderer below spells it in one
 * dialect's wire (or document) grammar, so the same tree reaches all
 * three parsers.
 */
export type AbstractCondition =    | {
    kind: 'leaf', 
    op: LeafOperator, 
    field: string, 
    value: string | string[] 
} |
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

function first(value: string | string[]) : string {
    return Array.isArray(value) ? value[0] ?? '' : value;
}

function many(value: string | string[]) : string[] {
    return Array.isArray(value) ? value : [value];
}

// ---------------------------------------------------------------------------

function quote(value: string) : string {
    return `'${value.replace(/'/g, '\'\'')}'`;
}

/**
 * The expression dialect (filters.md, On the wire): `ne` is no keyword
 * and travels as `not(eq(...))`, values are single-quoted.
 */
export function toExpression(input: AbstractCondition) : string {
    switch (input.kind) {
        case 'leaf': {
            switch (input.op) {
                case 'null':
                    return `eq(${input.field},null)`;
                case 'ne':
                    return `not(eq(${input.field},${quote(first(input.value))}))`;
                case 'in':
                    return `in(${input.field},${many(input.value).map(quote).join(',')})`;
                default:
                    return `${input.op}(${input.field},${quote(first(input.value))})`;
            }
        }
        case 'and':
        case 'or':
            return `${input.kind}(${input.children.map(toExpression).join(',')})`;
        case 'not':
            return `not(${toExpression(input.child)})`;
        case 'elemMatch':
            return `elemMatch(${input.field},${toExpression(input.child)})`;
        case 'size':
            return `size(${input.field},${quote(`${input.value}`)})`;
    }

    return '';
}

// ---------------------------------------------------------------------------

/**
 * A document value carries the type the wire dialects coerce the same
 * string to: the wire is untyped and coerces quoted numerals
 * (packages/parser-expression.md, The language; filters.md, Legacy simple
 * input), a document is typed and coerces nothing (packages/parser-mongo.md, The dialect).
 */
function typed(value: string | string[]) : Scalar {
    return parseFilterScalar(first(value));
}

function toMongoOperator(input: Extract<AbstractCondition, { kind: 'leaf' }>) : Record<string, unknown> {
    switch (input.op) {
        case 'null':
            return { $eq: null };
        case 'ne':
            return { $ne: typed(input.value) };
        case 'in':
            return { $in: many(input.value).map(typed) };
        case 'gt':
            return { $gt: typed(input.value) };
        default:
            return { $eq: typed(input.value) };
    }
}

/**
 * The interior of an `$elemMatch`: a condition on the element ITSELF
 * takes the operator-document form (`{ $gt: 5 }`, a nested
 * `{ $elemMatch: ... }`), every other one is a document relative to
 * the element. A `$this` key left inside a document is passed on as
 * is, for the parser to refuse.
 */
function toMongoInterior(input: AbstractCondition, negated: boolean) : Record<string, unknown> {
    if (input.kind === 'leaf' && input.field === ITSELF) {
        return toMongoOperator(input);
    }

    if (input.kind === 'size' && input.field === ITSELF) {
        return { $size: input.value };
    }

    if (input.kind === 'elemMatch' && input.field === ITSELF) {
        return { $elemMatch: toMongoInterior(input.child, negated) };
    }

    return renderMongo(input, negated);
}

function renderMongo(input: AbstractCondition, negated: boolean) : Record<string, unknown> {
    switch (input.kind) {
        case 'leaf': {
            if (input.op === 'null') {
                return { [input.field]: null };
            }

            return { [input.field]: toMongoOperator(input) };
        }
        case 'and':
        case 'or':
            return { [`$${input.kind}`]: input.children.map((child) => renderMongo(child, negated)) };
        case 'not': {
            // $not is a field-level operator and must not sit under a $nor
            // (parser-mongo refuses both nestings): anything else negates
            // through a one-element $nor.
            const { child } = input;

            if (!negated && child.kind === 'leaf') {
                return { [child.field]: { $not: toMongoOperator(child) } };
            }

            return { $nor: [renderMongo(child, true)] };
        }
        case 'elemMatch':
            return { [input.field]: { $elemMatch: toMongoInterior(input.child, negated) } };
        case 'size':
            return { [input.field]: { $size: input.value } };
    }

    return {};
}

/**
 * The MongoDB-style document (packages/parser-mongo).
 */
export function toMongo(input: AbstractCondition) : Record<string, unknown> {
    return renderMongo(input, false);
}

// ---------------------------------------------------------------------------

function toSimpleValue(input: Extract<AbstractCondition, { kind: 'leaf' }>) : string {
    switch (input.op) {
        case 'null':
            return 'null';
        case 'ne':
            return `!${first(input.value)}`;
        case 'in':
            return many(input.value).join(',');
        case 'gt':
            return `>${first(input.value)}`;
        default:
            return first(input.value);
    }
}

/**
 * The legacy simple dialect (filters.md, Legacy simple input): one key
 * per field, an AND of leaves only. Anything else (a compound, an array
 * operator, a field named twice, a one-value `in`, which the comma list
 * cannot tell from `eq`) is not expressible: `undefined`.
 */
export function toSimple(input: AbstractCondition) : Record<string, unknown> | undefined {
    const leaves = input.kind === 'and' ? input.children : [input];
    const output : Record<string, unknown> = {};

    for (const leaf of leaves) {
        if (leaf.kind !== 'leaf' || Object.hasOwn(output, leaf.field)) {
            return undefined;
        }

        if (leaf.op === 'in' && many(leaf.value).length < 2) {
            return undefined;
        }

        // an own property even for '__proto__', as a parsed query string carries it.
        Object.defineProperty(output, leaf.field, {
            value: toSimpleValue(leaf),
            enumerable: true,
            writable: true,
            configurable: true,
        });
    }

    return output;
}
