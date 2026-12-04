/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc, test } from '@fast-check/vitest';
import type { ParseQueryOptions, Query } from '@rapiq/core';
import { FieldOperator, isParseError } from '@rapiq/core';
import { ExpressionParser } from '@rapiq/parser-expression';
import { MongoParser } from '@rapiq/parser-mongo';
import { SimpleParser } from '@rapiq/parser-simple';
import type { FieldsInput } from './arbitraries/fields';
import { fieldsInput } from './arbitraries/fields';
import { graphModel } from './arbitraries/schema';
import { PROPERTY_PARAMETERS } from './config';
import type { GraphModel, SchemaModel } from './model';
import { buildRegistry } from './model';
import { checkPath } from './oracle';

type Parser = {
    parse(input: Record<string, unknown>, options: ParseQueryOptions) : Query,
    parseAsync(input: Record<string, unknown>, options: ParseQueryOptions) : Promise<Query>,
};

type Dialect = {
    name: string,
    parser: Parser,
    /** the same dialect over the model without any fields hook */
    unhooked: Parser,
};

/**
 * The model with every fields hook removed: what the client input alone
 * projects, so a level the hooks emptied can be told from one the client
 * emptied itself (an all-excluded level is the documented #1030 behavior).
 */
function withoutFieldsHooks(model: GraphModel) : GraphModel {
    const schemas : Record<string, SchemaModel> = {};

    for (const [name, schema] of Object.entries(model.schemas)) {
        schemas[name] = { ...schema, deny: { ...schema.deny, fields: [] } };
    }

    return { ...model, schemas };
}

function dialects(model: GraphModel) : Dialect[] {
    const registry = buildRegistry(model);
    const unhooked = buildRegistry(withoutFieldsHooks(model));

    return [
        {
            name: 'simple',
            parser: new SimpleParser(registry),
            unhooked: new SimpleParser(unhooked),
        },
        {
            name: 'expression',
            parser: new ExpressionParser(registry),
            unhooked: new ExpressionParser(unhooked),
        },
        {
            name: 'mongo',
            parser: new MongoParser(registry),
            unhooked: new MongoParser(unhooked),
        },
    ];
}

/**
 * The relation path of a field ('' for the root).
 */
function levelOf(path: string) : string {
    const index = path.lastIndexOf('.');

    return index === -1 ? '' : path.substring(0, index);
}

/**
 * The projection levels a query emits: the root and every included
 * relation except key-value ones, whose emptied fieldset implies no
 * include (fields.md).
 */
function levelsOf(model: GraphModel, query: Query) : string[] {
    const root = model.schemas[model.root] as SchemaModel;
    const output = [''];

    for (const relation of query.relations.value) {
        if (!root.keyValue.includes(relation.name.split('.')[0] as string)) {
            output.push(relation.name);
        }
    }

    return output;
}

function judge(
    model: GraphModel,
    input: FieldsInput,
    query: Query,
    unhooked: Query | undefined,
) : string[] {
    const failures : string[] = [];
    const root = model.schemas[model.root] as SchemaModel;
    const includes = query.relations.value.map((relation) => relation.name);
    const defaults = typeof input.relations === 'undefined' || input.relations.length === 0 ?
        (root.relationsDefault ?? []) :
        [];
    // an include, or a default standing in for an absent one, gates the
    // relation fields; without one a relation field auto-joins (schemas.md,
    // Relations are authorized wherever they are traversed).
    const gated = typeof input.relations !== 'undefined' || defaults.length > 0;

    for (const field of query.fields.value) {
        // an excluded name (a key-value key keeps its `-`) is no projection,
        // and is never judged (fields.md, Schema options).
        if (field.operator === FieldOperator.EXCLUDE) {
            continue;
        }

        const level = levelOf(field.name);
        const head = field.name.split('.')[0] as string;
        const keyValue = root.keyValue.includes(head);

        // fields of a relation require its include (fields.md, Fields of
        // related records); a key-value fieldset implies it.
        if (gated && level !== '' && !keyValue && !includes.includes(level)) {
            failures.push(`field '${field.name}': relation '${level}' is not included`);
        }

        // a name the client did not ask for below a default include is
        // one of the implicit projection: the include bypassed the
        // relations hook, so the hop through it does too.
        const defaulted = level !== '' &&
            !keyValue &&
            defaults.includes(head) &&
            !input.named.includes(field.name);

        const verdict = checkPath(model, 'fields', field.name, { defaulted });

        if (!verdict.permitted) {
            failures.push(`field '${field.name}': ${verdict.reason}`);
        }
    }

    // a level the hooks emptied would read as "every column" (fields.md):
    // the parse must fail closed instead. A level the client input empties
    // without any hook is the documented #1030 behavior.
    if (unhooked) {
        const projected = new Set(unhooked.fields.value.map((field) => levelOf(field.name)));
        const emitted = new Set(query.fields.value.map((field) => levelOf(field.name)));

        for (const level of levelsOf(model, query)) {
            if (projected.has(level) && !emitted.has(level)) {
                failures.push(`level '${level || '<root>'}' is emitted empty: the hooks emptied it`);
            }
        }
    }

    return failures;
}

function describeThrow(error: unknown) : string {
    return Error.isError(error) ? `${error.constructor.name}: ${error.message}` : String(error);
}

function attempt(parser: Parser, data: Record<string, unknown>, options: ParseQueryOptions) : Query | undefined {
    try {
        return parser.parse(data, options);
    } catch {
        return undefined;
    }
}

// throwOnFailure is drawn false twice as often: one unknown name among the
// generated ones fails a throwing parse, and only a parse that returns
// has a projection to judge.
const arbitrary = graphModel()
    .chain((model) => fc.tuple(fc.constant(model), fieldsInput(model), fc.constantFrom(false, false, true)));

describe('policy/fields', () => {
    test.prop([arbitrary], PROPERTY_PARAMETERS)('never projects a forbidden field', async ([model, input, throwOnFailure]) => {
        const data : Record<string, unknown> = {};

        if (typeof input.fields !== 'undefined') {
            data.fields = input.fields;
        }

        if (typeof input.relations !== 'undefined') {
            data.relations = input.relations;
        }

        for (const {
            name: dialect,
            parser,
            unhooked,
        } of dialects(model)) {
            // filters and sorts are masked out, so only the projection and
            // the includes it depends on are parsed.
            const options : ParseQueryOptions = {
                schema: model.root,
                throwOnFailure,
                parameters: ['relations', 'fields'],
            };
            const runs : [string, () => Promise<Query>][] = [
                ['parse', () => Promise.try(() => parser.parse(data, options))],
                ['parseAsync', () => parser.parseAsync(data, options)],
            ];
            const reference = attempt(unhooked, data, options);

            for (const [method, run] of runs) {
                const label = `${dialect}.${method} ${JSON.stringify(data)}`;
                let query : Query | undefined;

                try {
                    query = await run();
                } catch (error) {
                    expect(isParseError(error), `${label} threw ${describeThrow(error)}`).toBe(true);
                }

                if (query) {
                    expect(judge(model, input, query, reference), label).toEqual([]);
                }
            }
        }
    });
});
