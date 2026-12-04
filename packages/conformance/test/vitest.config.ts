/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        include: ['test/unit/**/*.{spec,test}.{ts,js}'],
        coverage: {
            provider: 'v8',
            // the package has no src/: its code is the harness the specs run
            // (schema and request models, the oracle, the shared support).
            include: ['test/{model,oracle,requests,support}/**/*.ts'],
        },
    },
});
