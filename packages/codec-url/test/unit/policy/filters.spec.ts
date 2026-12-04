/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc, test } from '@fast-check/vitest';
import type { IFilters, ParseQueryOptions, Query } from '@rapiq/core';
import { isParseError } from '@rapiq/core';
import { ExpressionParser } from '@rapiq/parser-expression';
import { MongoParser } from '@rapiq/parser-mongo';
import { SimpleParser } from '@rapiq/parser-simple';
import { condition } from './arbitraries/condition';
import { graphModel } from './arbitraries/schema';
import { collectFilterPaths } from './collect';
import { PROPERTY_PARAMETERS } from './config';
import type { GraphModel } from './model';
import { buildRegistry } from './model';
import type { Verdict } from './oracle';
import { checkArrayTarget, checkInteriorPath, checkPath } from './oracle';
import type { AbstractCondition } from './render';
import { toExpression, toMongo, toSimple } from './render';

type Parser = {
    parse(input: Record<string, unknown>, options: ParseQueryOptions) : Query,
    parseAsync(input: Record<string, unknown>, options: ParseQueryOptions) : Promise<Query>,
};

type Attempt = {
    dialect: string, 
    filters: unknown, 
    parser: Parser 
};

function attempts(model: GraphModel, input: AbstractCondition) : Attempt[] {
    const registry = buildRegistry(model);
    const output : Attempt[] = [
        {
            dialect: 'expression', 
            filters: toExpression(input), 
            parser: new ExpressionParser(registry), 
        },
        {
            dialect: 'mongo', 
            filters: toMongo(input), 
            parser: new MongoParser(registry), 
        },
    ];

    const simple = toSimple(input);

    if (typeof simple !== 'undefined') {
        output.push({
            dialect: 'simple', 
            filters: simple, 
            parser: new SimpleParser(registry), 
        });
    }

    return output;
}

function judge(model: GraphModel, filters: IFilters) : string[] {
    const failures : string[] = [];

    for (const entry of collectFilterPaths(filters)) {
        let verdict : Verdict;

        if (entry.array) {
            verdict = checkArrayTarget(model, [...entry.targets, entry.path]);
        } else if (entry.targets.length > 0) {
            verdict = checkInteriorPath(model, entry.targets, entry.path);
        } else {
            verdict = checkPath(model, 'filters', entry.path);
        }

        if (!verdict.permitted) {
            const where = entry.targets.length > 0 ? ` in [${entry.targets.join(', ')}]` : '';

            failures.push(`${entry.array ? 'target' : 'key'} '${entry.path}'${where}: ${verdict.reason}`);
        }
    }

    return failures;
}

function describeThrow(error: unknown) : string {
    return Error.isError(error) ? `${error.constructor.name}: ${error.message}` : String(error);
}

const arbitrary = graphModel()
    .chain((model) => fc.tuple(fc.constant(model), condition(model), fc.boolean()));

describe('policy/filters', () => {
    test.prop([arbitrary], PROPERTY_PARAMETERS)('never parses a forbidden filter key', async ([model, input, throwOnFailure]) => {
        for (const {
            dialect, 
            filters, 
            parser, 
        } of attempts(model, input)) {
            // fields and sorts are masked out: their defaults pass the fields
            // hook, which would fail the parse for reasons unrelated to filters.
            // Relations stay, so default includes meet the filter traversals.
            const options : ParseQueryOptions = {
                schema: model.root,
                throwOnFailure,
                parameters: ['relations', 'filters'],
            };
            const runs : [string, () => Promise<Query>][] = [
                ['parse', () => Promise.try(() => parser.parse({ filters }, options))],
                ['parseAsync', () => parser.parseAsync({ filters }, options)],
            ];

            for (const [method, run] of runs) {
                const label = `${dialect}.${method} ${JSON.stringify(filters)}`;
                let query : Query | undefined;

                try {
                    query = await run();
                } catch (error) {
                    expect(isParseError(error), `${label} threw ${describeThrow(error)}`).toBe(true);
                }

                if (query) {
                    expect(judge(model, query.filters), label).toEqual([]);
                }
            }
        }
    });
});
