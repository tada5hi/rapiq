/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * The deferred key gates of a query's included relations, compiled for
 * a batch of records.
 */
export type KeyValueGateApplier<T = Record<string, any>> = {
    /**
     * Gate the maps of `records`: one gate call per gated relation over
     * the keys of every record's map, then each map rebuilt with the
     * kept keys. The records are never mutated; a record with nothing to
     * gate is returned by reference.
     */
    apply(records: T[]): T[],
    /**
     * `apply` awaiting a gate that answers with a Promise.
     */
    applyAsync(records: T[]): Promise<T[]>,
};
