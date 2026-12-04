/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc, test } from '@fast-check/vitest';
import { PROPERTY_PARAMETERS } from '../support/config';

describe('policy/smoke', () => {
    test.prop([fc.integer()], PROPERTY_PARAMETERS)('runs a property under the suite parameters', (n) => {
        expect(n + 0).toBe(n);
    });
});
