/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueGateApplier } from '../parameter';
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
     * The projector of a single record, key gates included.
     */
    projector?: Projector<T>,
    /**
     * The key gates of the included relations, applied to the whole
     * page at once by `apply()`; `fieldsProjector` then projects each
     * record without them.
     */
    keyValueGateApplier?: KeyValueGateApplier<T>,
    fieldsProjector?: Projector<T>,
    slicer: Slicer,
    pagination: {
        limit?: number,
        offset?: number
    }
};
