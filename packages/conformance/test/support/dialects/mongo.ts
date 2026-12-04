/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { ITSELF, isObject } from '@rapiq/core';
import { MongoParser } from '@rapiq/parser-mongo';
import { parseFilterScalar } from '@rapiq/parser-simple';
import type { AbstractCondition, Leaf } from '../../requests/filters';
import type { Dialect } from './index';

/*
 * A document is typed and coerces nothing (packages/parser-mongo.md, The
 * dialect), so a value carries the type the wire dialects coerce the
 * same string to.
 */
function operator(input: Leaf) : Record<string, unknown> {
    const value = parseFilterScalar(input.value[0] ?? '');

    switch (input.op) {
        case 'null':
            return { $eq: null };
        case 'in':
            return { $in: input.value.map(parseFilterScalar) };
        default:
            return { [`$${input.op}`]: value };
    }
}

/**
 * Inside `$elemMatch` a condition on the element ITSELF takes the
 * operator-document form; a `$this` key anywhere else is passed on for
 * the parser to refuse.
 */
function interior(input: AbstractCondition, negated: boolean) : Record<string, unknown> {
    if (input.kind === 'leaf' && input.field === ITSELF) {
        return operator(input);
    }

    if (input.kind === 'size' && input.field === ITSELF) {
        return { $size: input.value };
    }

    if (input.kind === 'elemMatch' && input.field === ITSELF) {
        return { $elemMatch: interior(input.child, negated) };
    }

    return render(input, negated);
}

function render(input: AbstractCondition, negated = false) : Record<string, unknown> {
    switch (input.kind) {
        case 'leaf':
            return { [input.field]: input.op === 'null' ? null : operator(input) };
        case 'and':
        case 'or':
            return { [`$${input.kind}`]: input.children.map((child) => render(child, negated)) };
        case 'not':
            // `$not` is field-level and must not sit under a `$nor` (both
            // refused): anything else negates through a one-element `$nor`.
            return !negated && input.child.kind === 'leaf' ?
                { [input.child.field]: { $not: operator(input.child) } } :
                { $nor: [render(input.child, true)] };
        case 'elemMatch':
            return { [input.field]: { $elemMatch: interior(input.child, negated) } };
        case 'size':
            return { [input.field]: { $size: input.value } };
    }

    return {};
}

/**
 * Mongo cannot negate `$size` or `$elemMatch` (packages/parser-mongo.md,
 * Failure model: OPERATOR_UNSUPPORTED).
 */
function negatesArrayOperator(input: AbstractCondition, negated = false) : boolean {
    switch (input.kind) {
        case 'and':
        case 'or':
            return input.children.some((child) => negatesArrayOperator(child, negated));
        case 'not':
            return negatesArrayOperator(input.child, true);
        case 'elemMatch':
            return negated || negatesArrayOperator(input.child, negated);
        case 'size':
            return negated;
        default:
            return false;
    }
}

/** A `$this` key outside the operator form is a grammar error in mongo (packages/parser-mongo.md). */
function namesItself(input: unknown) : boolean {
    if (Array.isArray(input)) {
        return input.some(namesItself);
    }

    return isObject(input) && Object.entries(input).some(([key, value]) => key === ITSELF || namesItself(value));
}

/**
 * Mongo negates by De Morgan operator flipping (packages/parser-mongo.md,
 * Deviations from MongoDB) where the others keep a null-inclusive `not`
 * (filters.md, Negation): only a negated `eq`/`ne`/`in`/`null` leaf, which
 * has a negated twin, parses to the same tree.
 */
function negatesBeyondTwin(input: AbstractCondition) : boolean {
    switch (input.kind) {
        case 'and':
        case 'or':
            return input.children.some(negatesBeyondTwin);
        case 'not':
            return input.child.kind !== 'leaf' || input.child.op === 'gt';
        case 'elemMatch':
            return negatesBeyondTwin(input.child);
        default:
            return false;
    }
}

export const MONGO : Dialect = {
    name: 'mongo',
    createParser: (registry) => new MongoParser(registry),
    renderFilters: (condition) => render(condition),
    differences: {
        failsFast: false,
        groupsIssuesByRelation: false,
        reordersConjuncts: false,
        divergesOn: negatesBeyondTwin,
        cannotCompare: (condition) => negatesArrayOperator(condition) || namesItself(render(condition)),
    },
};
