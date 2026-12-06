/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    Comparator,
    Predicate,
    Projector,
    Slicer,
} from '../types';

export type CompiledQueryContext<T> = {
    predicate: Predicate,
    comparator?: Comparator<T>,
    /**
     * The projector of a single record, the mount of the key resolvers
     * included.
     */
    projector?: Projector<T>,
    /**
     * Mount the keys the key resolvers load onto copies of a page of
     * records, applied by `apply()` (`mount`) and `applyAsync()`
     * (`mountAsync`) before the projection; `fieldsProjector` then
     * projects each record.
     *
     * @internal
     */
    mount?: (records: T[]) => T[],
    /**
     * @internal
     */
    mountAsync?: (records: T[]) => Promise<T[]>,
    /**
     * Run one evaluation of the query (the filter pass of `apply()`):
     * the key resolvers read their rows once for it.
     *
     * @internal
     */
    evaluate?: <R>(fn: () => R) => R,
    fieldsProjector?: Projector<T>,
    slicer: Slicer,
    pagination: {
        limit?: number,
        offset?: number
    }
};
