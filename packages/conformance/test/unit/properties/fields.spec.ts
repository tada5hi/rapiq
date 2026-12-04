/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc, test } from '@fast-check/vitest';
import type { ParseQueryOptions } from '@rapiq/core';
import { ErrorCode } from '@rapiq/core';
import { graphModel } from '../../model/arbitrary';
import { defineGraph } from '../../model/fixtures';
import { buildRegistry, withoutHooks } from '../../model/registry';
import type { GraphModel } from '../../model/types';
import { refusedFields } from '../../oracle/fields';
import type { FieldsRequest } from '../../requests/fields';
import { fieldsRequest } from '../../requests/fields';
import { PROPERTY_PARAMETERS } from '../../support/config';
import { DIALECTS } from '../../support/dialects';
import { useLiveness } from '../../support/liveness';
import type { Run } from '../../support/outcome';
import { parseBothWays, queryOf } from '../../support/outcome';

// Invariant: no dialect, sync or async, projects a field the oracle refuses or emits a level empty that would widen.

type Judged = Run & { unhooked?: Run };

/**
 * Parse `request` in every dialect, both ways, next to a parse of the
 * same request without fields hooks (what the client input alone projects).
 */
async function parseEverywhere(model: GraphModel, request: FieldsRequest, throwOnFailure: boolean) : Promise<Judged[]> {
    const registry = buildRegistry(model);
    const unhooked = buildRegistry(withoutHooks(model, ['fields']));
    const options : ParseQueryOptions = {
        schema: model.root, 
        throwOnFailure, 
        parameters: ['relations', 'fields'], 
    };
    const data = Object.fromEntries(Object.entries({ fields: request.fields, relations: request.relations })
        .filter(([, value]) => typeof value !== 'undefined'));
    const runs : Judged[] = [];

    for (const dialect of DIALECTS) {
        const [reference] = await parseBothWays(dialect.name, dialect.createParser(unhooked), data, options);

        for (const run of await parseBothWays(dialect.name, dialect.createParser(registry), data, options)) {
            runs.push({ ...run, unhooked: reference });
        }
    }

    return runs;
}

describe('policy/fields', () => {
    it('should refuse fields[items]=secret when the hook denies the only item field and the include would hydrate every column', async () => {
        const model = defineGraph({ s2: { allowed: { fields: ['secret'] }, deny: { fields: ['secret'] } } });

        for (const { label, outcome } of await parseEverywhere(model, {
            fields: { items: ['secret'] }, 
            relations: ['items'], 
            named: [], 
        }, false)) {
            expect(outcome, label).toEqual({ codes: expect.arrayContaining([ErrorCode.KEY_VALIDATE_REJECTED]) });
        }
    });

    const observe = useLiveness('policy/fields');
    // throwOnFailure is drawn false twice as often: only a parse that returns has a projection to judge.
    const scenario = graphModel().chain((model) => fc.tuple(fc.constant(model), fieldsRequest(model), fc.constantFrom(false, false, true)));

    test.prop([scenario], PROPERTY_PARAMETERS)('should never project a field the oracle refuses', async ([model, request, throwOnFailure]) => {
        for (const {
            label, 
            outcome, 
            unhooked, 
        } of await parseEverywhere(model, request, throwOnFailure)) {
            const query = queryOf(outcome);

            if (query) {
                expect(refusedFields(model, request, query, unhooked && queryOf(unhooked.outcome)), label).toEqual([]);
            }

            observe(!!query && query.fields.value.length > 0);
        }
    });
});
