/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc, test } from '@fast-check/vitest';
import type { ParseQueryOptions, Query } from '@rapiq/core';
import { isObject, isParseError } from '@rapiq/core';
import { ExpressionParser } from '@rapiq/parser-expression';
import { MongoParser } from '@rapiq/parser-mongo';
import { SimpleParser } from '@rapiq/parser-simple';
import { relationsInput, sortsInput, traversalInput } from '../../arbitraries/request';
import { graphModel } from '../../model/arbitrary';
import { collectFilterPaths } from '../../support/collect';
import { PROPERTY_PARAMETERS } from '../../support/config';
import type { GraphModel, SchemaModel } from '../../model/model';
import { buildRegistry } from '../../model/model';
import { checkPath } from '../../oracle/oracle';
import type { Parser } from '../../support/parse';
import { describeThrow, parseRuns, tryParse } from '../../support/parse';
import { useLiveness } from '../../support/liveness';
import type { AbstractCondition } from '../../support/render';
import { toExpression, toMongo, toSimple } from '../../support/render';

type Request = {
    sorts?: string[],
    relations?: string[],
    filter?: AbstractCondition,
    form: Form,
};

/**
 * How the request spells sorts and includes: an array, a comma list, or
 * (sorts only, includes fall back to an array) a nested record of
 * directions (sort.md, Parser input shapes).
 */
type Form = 'array' | 'string' | 'record';

type Attempt = {
    dialect: string,
    data: Record<string, unknown>,
    parser: Parser,
    /** the same dialect over the model without any hook */
    unhooked: Parser,
};

/**
 * The model with every hook removed. Its parse shows which relations
 * the client's sorts and filters traverse once the allow-lists have
 * resolved them, so which default includes a hook may still prune.
 */
function withoutHooks(model: GraphModel) : GraphModel {
    const schemas : Record<string, SchemaModel> = {};

    for (const [name, schema] of Object.entries(model.schemas)) {
        schemas[name] = {
            ...schema,
            deny: {
                fields: [],
                filters: [],
                sorts: [],
                relations: [],
            },
        };
    }

    return { ...model, schemas };
}

function spell(input: string[], form: Form) : string | string[] {
    return form === 'string' ? input.join(',') : input;
}

/**
 * `-items.id` as `{ items: { id: 'DESC' } }`. A later key overwrites an
 * earlier one it collides with, as a client's record would.
 */
function spellSorts(input: string[], form: Form) : unknown {
    if (form !== 'record') {
        return spell(input, form);
    }

    const output : Record<string, unknown> = {};

    for (const item of input) {
        const descending = item.startsWith('-');
        const segments = (descending ? item.substring(1) : item).split('.');
        let cursor = output;

        for (const segment of segments.slice(0, -1)) {
            const next = cursor[segment];

            cursor[segment] = isObject(next) ? next : {};
            cursor = cursor[segment] as Record<string, unknown>;
        }

        cursor[segments[segments.length - 1] as string] = descending ? 'DESC' : 'ASC';
    }

    return output;
}

function attempts(model: GraphModel, request: Request) : Attempt[] {
    const registry = buildRegistry(model);
    const unhooked = buildRegistry(withoutHooks(model));
    const base : Record<string, unknown> = {};

    if (typeof request.sorts !== 'undefined') {
        base.sorts = spellSorts(request.sorts, request.form);
    }

    if (typeof request.relations !== 'undefined') {
        base.relations = spell(request.relations, request.form);
    }

    const output : Attempt[] = [
        {
            dialect: 'expression',
            data: request.filter ? { ...base, filters: toExpression(request.filter) } : base,
            parser: new ExpressionParser(registry),
            unhooked: new ExpressionParser(unhooked),
        },
        {
            dialect: 'mongo',
            data: request.filter ? { ...base, filters: toMongo(request.filter) } : base,
            parser: new MongoParser(registry),
            unhooked: new MongoParser(unhooked),
        },
    ];

    const simple = request.filter ? toSimple(request.filter) : undefined;

    output.push({
        dialect: 'simple',
        data: simple ? { ...base, filters: simple } : base,
        parser: new SimpleParser(registry),
        unhooked: new SimpleParser(unhooked),
    });

    return output;
}

function head(path: string) : string {
    return path.split('.')[0] as string;
}

/**
 * The root relations the client's sorts and filters traverse, read off
 * the hook-free parse: a key the allow-lists resolve records its
 * traversal for the relations hook, whatever a leaf hook says of it.
 */
function traversed(query: Query | undefined) : Set<string> {
    const output = new Set<string>();

    if (!query) {
        return output;
    }

    for (const sort of query.sorts.value) {
        if (sort.name.includes('.')) {
            output.add(head(sort.name));
        }
    }

    for (const entry of collectFilterPaths(query.filters)) {
        const path = entry.targets[0] ?? entry.path;

        if (path.includes('.') || (entry.array && entry.targets.length === 0)) {
            output.add(head(path));
        }
    }

    return output;
}

function judgeSorts(model: GraphModel, query: Query) : string[] {
    const root = model.schemas[model.root] as SchemaModel;
    const failures : string[] = [];

    for (const sort of query.sorts.value) {
        // a map has no order, and the bare name is no column (relations.md,
        // Key-value relations): never sortable, whatever the allow-lists say.
        if (root.keyValue.includes(head(sort.name))) {
            failures.push(`sort '${sort.name}': sorts a key-value relation`);
        }

        const verdict = checkPath(model, 'sorts', sort.name);

        if (!verdict.permitted) {
            failures.push(`sort '${sort.name}': ${verdict.reason}`);
        }
    }

    return failures;
}

function judgeRelations(
    model: GraphModel,
    request: Request,
    query: Query,
    traversal: Set<string>,
) : string[] {
    const failures : string[] = [];
    // a blank include reads as absent and gets the default (relations.md,
    // Default includes).
    const absent = typeof request.relations === 'undefined' || request.relations.length === 0;

    for (const relation of query.relations.value) {
        // a default bypasses the relations hook, unless a client sort or
        // filter traverses the same relation: that traversal is judged,
        // and a refusal prunes the default with it.
        const defaulted = absent && !traversal.has(head(relation.name));
        const verdict = checkPath(model, 'relations', relation.name, { defaulted });

        if (!verdict.permitted) {
            failures.push(`include '${relation.name}'${defaulted ? ' (default)' : ''}: ${verdict.reason}`);
        }
    }

    return failures;
}

async function check(
    model: GraphModel,
    request: Request,
    throwOnFailure: boolean,
    judge: (query: Query, traversal: Set<string>) => string[],
    output: (query: Query) => unknown[],
    liveness: ReturnType<typeof useLiveness>,
) {
    for (const {
        dialect,
        data,
        parser,
        unhooked,
    } of attempts(model, request)) {
        // fields are masked out: their defaults pass the fields hook, which
        // would fail the parse for reasons unrelated to sorts and includes.
        const options : ParseQueryOptions = {
            schema: model.root,
            throwOnFailure,
            parameters: ['relations', 'sorts', 'filters'],
        };
        const runs = parseRuns(parser, data, options);
        const traversal = traversed(tryParse(unhooked, data, { ...options, throwOnFailure: false }));

        for (const [method, run] of runs) {
            const label = `${dialect}.${method} ${JSON.stringify(data)}`;
            let query : Query | undefined;

            try {
                query = await run();
            } catch (error) {
                expect(isParseError(error), `${label} threw ${describeThrow(error)}`).toBe(true);
            }

            if (query) {
                expect(judge(query, traversal), label).toEqual([]);
            }

            liveness.observe(!!query && output(query).length > 0);
        }
    }
}

// throwOnFailure is drawn false twice as often: one unknown key among the
// generated ones fails a throwing parse, and only a parse that returns
// has sorts and includes to judge.
const sortsArbitrary = graphModel()
    .chain((model) => fc.tuple(
        fc.constant(model),
        fc.record({
            sorts: sortsInput(model),
            relations: relationsInput(model),
            form: fc.constantFrom<Form>('array', 'string', 'record'),
        }),
        fc.constantFrom(false, false, true),
    ));

const relationsArbitrary = graphModel()
    .chain((model) => fc.tuple(
        fc.constant(model),
        fc.record({
            sorts: fc.option(sortsInput(model), { nil: undefined }),
            relations: relationsInput(model),
            filter: fc.option(traversalInput(model), { nil: undefined }),
            form: fc.constantFrom<Form>('array', 'string', 'record'),
        }),
        fc.constantFrom(false, false, true),
    ));

describe('policy/sorts-relations', () => {
    describe('sorts', () => {
        const liveness = useLiveness('policy/sorts');

        test.prop([sortsArbitrary], PROPERTY_PARAMETERS)('never parses a forbidden sort key', async ([model, request, throwOnFailure]) => {
            await check(
                model,
                request,
                throwOnFailure,
                (query) => judgeSorts(model, query),
                (query) => query.sorts.value,
                liveness,
            );
        });
    });

    describe('relations', () => {
        const liveness = useLiveness('policy/relations');

        test.prop([relationsArbitrary], PROPERTY_PARAMETERS)('never includes a forbidden relation', async ([model, request, throwOnFailure]) => {
            await check(
                model,
                request,
                throwOnFailure,
                (query, traversal) => judgeRelations(model, request, query, traversal),
                (query) => query.relations.value,
                liveness,
            );
        });
    });
});
