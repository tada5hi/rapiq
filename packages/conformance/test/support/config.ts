/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { Parameters } from 'fast-check';

function readInteger(value: string | undefined) : number | undefined {
    const parsed = Number.parseInt(value ?? '', 10);

    return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * The run settings of every property: RAPIQ_PROPERTY_RUNS (default 200),
 * and RAPIQ_PROPERTY_SEED / RAPIQ_PROPERTY_PATH to replay the shrunk
 * counterexample a failure reports. `Parameters<any>`: Parameters<T> is
 * invariant in T, so no concrete T fits every arbitrary tuple.
 */
export const PROPERTY_PARAMETERS : Parameters<any> = {
    numRuns: readInteger(process.env.RAPIQ_PROPERTY_RUNS) ?? 200,
    seed: readInteger(process.env.RAPIQ_PROPERTY_SEED),
    path: process.env.RAPIQ_PROPERTY_PATH || undefined,
};
