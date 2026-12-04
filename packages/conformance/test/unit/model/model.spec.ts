/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc, test } from '@fast-check/vitest';
import { graphModel } from '../../model/arbitrary';
import { PROPERTY_PARAMETERS } from '../../support/config';
import type { Parameter } from '../../model/model';
import { buildRegistry } from '../../model/model';

const PARAMETERS : Parameter[] = ['fields', 'filters', 'sorts', 'relations'];

describe('policy/model', () => {
    test.prop([graphModel()], PROPERTY_PARAMETERS)('builds a registry for every generated graph', (model) => {
        expect(buildRegistry(model).get(model.root)).toBeDefined();
    });

    test.prop([graphModel()], PROPERTY_PARAMETERS)('declares only relations that target a schema of the graph', (model) => {
        for (const schema of Object.values(model.schemas)) {
            for (const target of Object.values(schema.relations)) {
                expect(Object.keys(model.schemas)).toContain(target);
            }
        }
    });

    // a generator that never declares an alias leaves every mapping path of
    // the parsers unchecked, so a regression of it must fail loudly.
    it('declares mapping aliases, a relation name among them', () => {
        const models = fc.sample(graphModel(), { numRuns: 500, seed: 1 });

        for (const parameter of PARAMETERS) {
            const declared = models.some((model) => Object.values(model.schemas)
                .some((schema) => Object.keys(schema.mapping[parameter]).length > 0));

            expect(declared, parameter).toBe(true);
        }

        const shadowed = models.some((model) => Object.values(model.schemas)
            .some((schema) => Object.keys(schema.mapping.filters)
                .some((alias) => Object.hasOwn(schema.relations, alias))));

        expect(shadowed).toBe(true);
    });
});
