/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc } from '@fast-check/vitest';
import { graphModel } from '../../model/arbitrary';

// Invariant: the generator reaches the mapping paths of the parsers; one that never declares an alias leaves them unchecked.

describe('policy/model', () => {
    const schemas = fc.sample(graphModel(), { numRuns: 500, seed: 1 }).flatMap((model) => Object.values(model.schemas));

    it.each(['fields', 'filters'] as const)('should declare %s mapping aliases', (parameter) => {
        expect(schemas.some((schema) => Object.keys(schema.mapping[parameter]).length > 0)).toBe(true);
    });

    it('should declare a relation name as a filters alias of another relation', () => {
        expect(schemas.some((schema) => Object.keys(schema.mapping.filters).some((alias) => Object.hasOwn(schema.relations, alias)))).toBe(true);
    });
});
