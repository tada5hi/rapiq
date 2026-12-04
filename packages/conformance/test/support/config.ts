/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { Parameters } from 'fast-check';

function readInteger(value: string | undefined): number | undefined {
    if (typeof value === 'undefined' || value === '') {
        return undefined;
    }

    const parsed = Number.parseInt(value, 10);

    return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * Shared run configuration of every policy property.
 *
 * RAPIQ_PROPERTY_RUNS: number of runs (default 200)
 * RAPIQ_PROPERTY_SEED: replay seed of a failing run
 * RAPIQ_PROPERTY_PATH: replay path of a failing run
 *
 * A failure is shrunk (fast-check's `endOnFailure` stays unset: set, it
 * stops at the first failure without shrinking), and the reported seed
 * and path replay the shrunk counterexample.
 *
 * Typed `Parameters<any>`: Parameters<T> is invariant in T (it carries
 * predicate-typed callbacks), so no concrete T fits every arbitrary tuple.
 */
export const PROPERTY_PARAMETERS: Parameters<any> = {
    numRuns: readInteger(process.env.RAPIQ_PROPERTY_RUNS) ?? 200,
    seed: readInteger(process.env.RAPIQ_PROPERTY_SEED),
    path: process.env.RAPIQ_PROPERTY_PATH || undefined,
};
