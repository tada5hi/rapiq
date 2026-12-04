/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { test } from '@fast-check/vitest';
import { graphModel } from './arbitraries/schema';
import { PROPERTY_PARAMETERS } from './config';
import { buildRegistry } from './model';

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
});
