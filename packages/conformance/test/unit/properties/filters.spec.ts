/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc, test } from '@fast-check/vitest';
import type { ParseQueryOptions } from '@rapiq/core';
import { graphModel } from '../../model/arbitrary';
import { defineGraph } from '../../model/fixtures';
import { buildRegistry } from '../../model/registry';
import type { GraphModel } from '../../model/types';
import { refusedFilterKeys } from '../../oracle/filters';
import type { AbstractCondition } from '../../requests/filters';
import { condition } from '../../requests/filters';
import { PROPERTY_PARAMETERS } from '../../support/config';
import { DIALECTS } from '../../support/dialects';
import { useLiveness } from '../../support/liveness';
import type { Run } from '../../support/outcome';
import { parseBothWays, queryOf } from '../../support/outcome';

// Invariant: no dialect, sync or async, returns a filter key or array target the oracle refuses.

/** Parse `input` in every dialect that can spell it, both ways; relations stay so default includes meet the traversals. */
async function parseEverywhere(model: GraphModel, input: AbstractCondition, throwOnFailure: boolean) : Promise<Run[]> {
    const registry = buildRegistry(model);
    const options : ParseQueryOptions = {
        schema: model.root, 
        throwOnFailure, 
        parameters: ['relations', 'filters'], 
    };
    const runs : Run[] = [];

    for (const dialect of DIALECTS) {
        const filters = dialect.renderFilters(input);

        if (typeof filters !== 'undefined') {
            runs.push(...await parseBothWays(dialect.name, dialect.createParser(registry), { filters }, options));
        }
    }

    return runs;
}

describe('policy/filters', () => {
    it('should drop elemMatch(realm, eq(secret)) when the root hook denies realm.secret', async () => {
        const model = defineGraph({ s0: { relations: { realm: 's1' }, deny: { filters: ['realm.secret'] } } });
        const input : AbstractCondition = {
            kind: 'elemMatch',
            field: 'realm',
            child: {
                kind: 'leaf', 
                op: 'eq', 
                field: 'secret', 
                value: ['x'],
            },
        };

        for (const { label, outcome } of await parseEverywhere(model, input, false)) {
            expect(queryOf(outcome)?.filters.value, label).toEqual([]);
        }
    });

    const observe = useLiveness('policy/filters');
    const scenario = graphModel().chain((model) => fc.tuple(fc.constant(model), condition(model), fc.boolean()));

    test.prop([scenario], PROPERTY_PARAMETERS)('should never return a filter key the oracle refuses', async ([model, input, throwOnFailure]) => {
        for (const { label, outcome } of await parseEverywhere(model, input, throwOnFailure)) {
            const query = queryOf(outcome);

            if (query) {
                expect(refusedFilterKeys(model, query.filters), label).toEqual([]);
            }

            observe(!!query && query.filters.value.length > 0);
        }
    });
});
