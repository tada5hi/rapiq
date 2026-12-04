/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { flattenIssueItems } from '@ebec/core';
import { fc, test } from '@fast-check/vitest';
import type { IFilters, ParseQueryOptions } from '@rapiq/core';
import {
    ITSELF,
    isObject,
    isParseError,
    toIssuePath,
} from '@rapiq/core';
import { ExpressionParser } from '@rapiq/parser-expression';
import { MongoParser } from '@rapiq/parser-mongo';
import { SimpleParser } from '@rapiq/parser-simple';
import { condition } from './arbitraries/condition';
import { graphModel } from './arbitraries/schema';
import { PROPERTY_PARAMETERS } from './config';
import type { GraphModel } from './model';
import { buildRegistry } from './model';
import type { Parser } from './parse';
import { describeThrow, parseRuns } from './parse';
import type { AbstractCondition } from './render';
import { toExpression, toMongo, toSimple } from './render';

type Dialect = {
    name: string,
    filters: unknown,
    parser: Parser,
    /**
     * The dialect resolves keys under an always-throwing scope and stops at
     * the first key violation (guide/errors.md, The raise condition: "A
     * site that fails fast rather than recording"), so it records a subset
     * of the issues a collecting dialect records.
     */
    failFast: boolean,
    /**
     * The dialect negates algebraically, by De Morgan operator flipping
     * (packages/parser-mongo.md, Deviations from MongoDB), where the others
     * keep a null-inclusive `not` node (guide/filters.md, Negation), so the
     * parsed trees of a negation are not comparable.
     */
    algebraic: boolean,
    /**
     * The dialect's keys combine with AND (guide/filters.md, Legacy simple
     * input: "Multiple keys combine with **and**"), but it groups fields
     * before relation paths, so its root conjuncts are compared in no
     * particular order.
     */
    unordered: boolean,
    /**
     * The dialect groups its keys by relation prefix before resolving them,
     * so a rejected relation is ONE issue for every key below it, where the
     * other dialects record one per key. No doc states either granularity:
     * an open finding (task-7-report.md, C5), so codes are compared as sets.
     */
    grouped: boolean,
};

/**
 * What one parse ends in: the parsed filters, or the sorted issue codes
 * of the parse error it threw.
 */
type Outcome = { filters: IFilters } | { codes: string[] };

type Result = Dialect & {
    label: string,
    outcome: Outcome,
};

/**
 * Two dialects agree when they parse the same filters, or both refuse the
 * condition with the same issue codes. A fail-fast dialect only needs its
 * codes among the collecting dialect's codes, and an algebraic negation
 * only needs to be accepted too.
 */
function compare(a: Result, b: Result) {
    const message = `${b.label} differs from ${a.label}`;

    if ('codes' in a.outcome && 'codes' in b.outcome && a.failFast !== b.failFast) {
        const fast = a.failFast ? a.outcome.codes : b.outcome.codes;
        const full = a.failFast ? b.outcome.codes : a.outcome.codes;

        expect(full, message).toEqual(expect.arrayContaining(fast));

        return;
    }

    if ('codes' in a.outcome && 'codes' in b.outcome && (a.grouped || b.grouped)) {
        expect(new Set(b.outcome.codes), message).toEqual(new Set(a.outcome.codes));

        return;
    }

    if ('filters' in a.outcome && 'filters' in b.outcome) {
        if (a.algebraic || b.algebraic) {
            return;
        }

        if (a.unordered || b.unordered) {
            expect(conjuncts(b.outcome.filters), message).toEqual(conjuncts(a.outcome.filters));

            return;
        }
    }

    expect(b.outcome, message).toEqual(a.outcome);
}

/**
 * The root conjuncts of a parsed AND, in a canonical order.
 */
function conjuncts(input: IFilters) : { operator: string, value: string[] } {
    return {
        operator: input.operator,
        value: input.value.map((child) => JSON.stringify(child)).sort(),
    };
}

/**
 * Whether a negation in the tree is more than a negated twin of a leaf
 * (`not(eq)` is `ne`, `not(in)` is `nin`, packages/parser-expression.md,
 * The language): only those parse to the same tree in every dialect.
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

/**
 * Whether an array operator sits below a negation. The mongo dialect
 * cannot negate `$size` or `$elemMatch` (packages/parser-mongo.md, Failure
 * model: "non-negatable operators under `$not`/`$nor`" raise
 * `OPERATOR_UNSUPPORTED`), so such a condition has no mongo spelling.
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

/**
 * Whether the document names the element ITSELF as a key. The mongo
 * dialect addresses the element only through an operator object directly
 * below `$elemMatch` (packages/parser-mongo.md, The dialect); anywhere else
 * `$this` is a `$`-prefixed key, which is never a field name but a grammar
 * error (packages/parser-mongo.md, Failure model).
 */
function namesItself(input: unknown) : boolean {
    if (Array.isArray(input)) {
        return input.some(namesItself);
    }

    if (!isObject(input)) {
        return false;
    }

    return Object.entries(input).some(([key, value]) => key === ITSELF || namesItself(value));
}

const RESERVED = ['__proto__', 'constructor', 'prototype'];

/**
 * Whether a simple filter key has a reserved segment. The simple dialect
 * refuses such a key as a hostile input (`inputInvalid`, before any
 * resolution), the expression and mongo dialects resolve it like any other
 * name, so on an open schema they accept it. No doc states either reading:
 * an open finding awaiting a decision (task-7-report.md, C6), excluded
 * here until then. The list restates core's internal `isUnsafeKey`.
 */
function namesReserved(input: Record<string, unknown>) : boolean {
    return Object.keys(input).some((key) => toIssuePath(key).some((segment) => RESERVED.includes(segment)));
}

function dialects(model: GraphModel, input: AbstractCondition) : Dialect[] {
    const registry = buildRegistry(model);
    const output : Dialect[] = [
        {
            name: 'expression',
            filters: toExpression(input),
            parser: new ExpressionParser(registry),
            failFast: true,
            algebraic: false,
            unordered: false,
            grouped: false,
        },
    ];

    const mongo = toMongo(input);

    if (!negatesArrayOperator(input) && !namesItself(mongo)) {
        output.push({
            name: 'mongo',
            filters: mongo,
            parser: new MongoParser(registry),
            failFast: false,
            algebraic: negatesBeyondTwin(input),
            unordered: false,
            grouped: false,
        });
    }

    const simple = toSimple(input);

    if (typeof simple !== 'undefined' && !namesReserved(simple)) {
        output.push({
            name: 'simple',
            filters: simple,
            parser: new SimpleParser(registry),
            failFast: false,
            algebraic: false,
            unordered: true,
            grouped: true,
        });
    }

    return output;
}

async function attempt(dialect: Dialect, options: ParseQueryOptions) : Promise<Result> {
    let result : Result | undefined;

    for (const [method, run] of parseRuns(dialect.parser, { filters: dialect.filters }, options)) {
        const label = `${dialect.name}.${method} ${JSON.stringify(dialect.filters)}`;
        let outcome : Outcome;

        try {
            outcome = { filters: (await run()).filters };
        } catch (error) {
            if (!isParseError(error)) {
                throw new Error(`${label} threw ${describeThrow(error)}`, { cause: error });
            }

            outcome = { codes: flattenIssueItems([...error.issues]).map((issue) => issue.code).sort() };
        }

        if (result) {
            expect(outcome, `${label} differs from ${result.label}`).toEqual(result.outcome);
        } else {
            result = {
                ...dialect,
                label,
                outcome,
            };
        }
    }

    return result as Result;
}

const arbitrary = graphModel()
    .chain((model) => fc.tuple(fc.constant(model), condition(model)));

describe('policy/agreement', () => {
    test.prop([arbitrary], PROPERTY_PARAMETERS)('parses the same condition alike in every dialect and mode', async ([model, input]) => {
        // Only throwing parses are compared: the expression dialect throws on
        // every key violation, so a dropping parse is not comparable across
        // dialects. fields and sorts are masked out as in the filters property.
        const options : ParseQueryOptions = {
            schema: model.root,
            throwOnFailure: true,
            parameters: ['relations', 'filters'],
        };

        const results : Result[] = [];

        for (const dialect of dialects(model, input)) {
            results.push(await attempt(dialect, options));
        }

        for (const [index, a] of results.entries()) {
            for (const b of results.slice(index + 1)) {
                compare(a, b);
            }
        }
    });
});
