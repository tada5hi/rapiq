/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc, test } from '@fast-check/vitest';
import type { IFilters, ParseQueryOptions } from '@rapiq/core';
import { ErrorCode } from '@rapiq/core';
import { graphModel } from '../../model/arbitrary';
import { defineGraph } from '../../model/fixtures';
import { buildRegistry } from '../../model/registry';
import type { GraphModel } from '../../model/types';
import type { AbstractCondition } from '../../requests/filters';
import { condition } from '../../requests/filters';
import { PROPERTY_PARAMETERS } from '../../support/config';
import type { Dialect } from '../../support/dialects';
import { DIALECTS } from '../../support/dialects';
import { useLiveness } from '../../support/liveness';
import { parseBothWays } from '../../support/outcome';

// Invariant: every dialect that can spell a condition parses it like the others, and parse like parseAsync.

type Result = {
    dialect: Dialect, 
    label: string, 
    outcome: { filters: IFilters } | { codes: string[] } 
};

/**
 * One throwing parse per comparable dialect (a dropping parse is not
 * comparable: the expression dialect throws on every key violation),
 * after checking that parseAsync ends the same way.
 */
async function parseComparable(model: GraphModel, input: AbstractCondition) : Promise<Result[]> {
    const registry = buildRegistry(model);
    const options : ParseQueryOptions = {
        schema: model.root, 
        throwOnFailure: true, 
        parameters: ['relations', 'filters'], 
    };
    const results : Result[] = [];

    for (const dialect of DIALECTS) {
        const filters = dialect.renderFilters(input);

        if (typeof filters === 'undefined' || dialect.differences.cannotCompare(input)) {
            continue;
        }

        const [sync, async] = (await parseBothWays(dialect.name, dialect.createParser(registry), { filters }, options))
            .map(({ label, outcome }) => ({
                dialect, 
                label, 
                outcome: 'query' in outcome ? { filters: outcome.query.filters } : outcome, 
            })) as [Result, Result];

        expect(async.outcome, `${async.label} differs from ${sync.label}`).toEqual(sync.outcome);
        results.push(sync);
    }

    return results;
}

/** The root conjuncts of a parsed AND in a canonical order. */
function conjuncts(input: IFilters) : string[] {
    return [input.operator, ...input.value.map((child) => JSON.stringify(child)).sort()];
}

/** Two dialects agree up to their documented differences (support/dialects). */
function expectAgreement(a: Result, b: Result, input: AbstractCondition) {
    const message = `${b.label} differs from ${a.label}`;
    const differs = (key: 'failsFast' | 'groupsIssuesByRelation' | 'reordersConjuncts') => a.dialect.differences[key] || b.dialect.differences[key];

    if ('codes' in a.outcome && 'codes' in b.outcome) {
        if (a.dialect.differences.failsFast !== b.dialect.differences.failsFast) {
            const [fast, full] = a.dialect.differences.failsFast ? [a.outcome, b.outcome] : [b.outcome, a.outcome];

            expect(full.codes, message).toEqual(expect.arrayContaining(fast.codes));
        } else if (differs('groupsIssuesByRelation')) {
            expect(new Set(b.outcome.codes), message).toEqual(new Set(a.outcome.codes));
        } else {
            expect(b.outcome, message).toEqual(a.outcome);
        }
    } else if ('filters' in a.outcome && 'filters' in b.outcome) {
        if (a.dialect.differences.divergesOn(input) || b.dialect.differences.divergesOn(input)) {
            return;
        }

        if (differs('reordersConjuncts')) {
            expect(conjuncts(b.outcome.filters), message).toEqual(conjuncts(a.outcome.filters));
        } else {
            expect(b.outcome, message).toEqual(a.outcome);
        }
    } else {
        expect(b.outcome, message).toEqual(a.outcome);
    }
}

describe('policy/agreement', () => {
    it('should refuse eq(secret) alike in every dialect when the filters allow-list holds only name', async () => {
        const model = defineGraph({ s0: { allowed: { filters: ['name'] } } });
        const results = await parseComparable(model, {
            kind: 'leaf', 
            op: 'eq', 
            field: 'secret', 
            value: ['x'],
        });

        expect(results.map((result) => result.outcome)).toEqual(DIALECTS.map(() => ({ codes: [ErrorCode.KEY_NOT_ALLOWED] })));
    });

    const observe = useLiveness('policy/agreement');
    const scenario = graphModel().chain((model) => fc.tuple(fc.constant(model), condition(model)));

    test.prop([scenario], PROPERTY_PARAMETERS)('should parse a condition alike in every dialect and mode', async ([model, input]) => {
        const results = await parseComparable(model, input);

        for (const [index, a] of results.entries()) {
            observe('filters' in a.outcome && a.outcome.filters.value.length > 0);

            for (const b of results.slice(index + 1)) {
                expectAgreement(a, b, input);
            }
        }
    });
});
