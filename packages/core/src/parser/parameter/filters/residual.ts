/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isCondition, isFilter, isFilters } from '../../../parameter';
import type { ICondition } from '../../../parameter';

/**
 * Preserved conditions a filters `validate` hook of an OWNER schema (a
 * schema reached through a relation, not the parse's root) attached to
 * a leaf. Relation pruning tells them apart from a root hook's residual:
 * one that needs a rejected relation refuses the client leaf that brought
 * it (a parse error), while a root residual needing a rejected relation
 * stays a server contradiction (`SchemaError`).
 *
 * Identity-keyed, so a rebuilt node must be re-marked
 * ({@link carryOwnerResidual}); a mark that gets lost falls back to the
 * root (server contradiction) verdict, never to a silent drop.
 */
const OWNER_RESIDUALS = new WeakSet<ICondition>();

/**
 * Mark every preserved node of a replacement an owner hook returned,
 * except `leaf`, the judged leaf itself (and everything below it), which
 * the hook did not introduce.
 *
 * @internal
 */
export function markOwnerResidual(input: ICondition, leaf?: ICondition) : void {
    if (input === leaf) {
        return;
    }

    if (input.preserved === true) {
        OWNER_RESIDUALS.add(input);
    }

    if (isFilters(input)) {
        for (const child of input.value) {
            markOwnerResidual(child, leaf);
        }

        return;
    }

    if (isFilter(input) && isCondition(input.value)) {
        markOwnerResidual(input.value, leaf);
    }
}

/**
 * @internal
 */
export function isOwnerResidual(input: ICondition) : boolean {
    return OWNER_RESIDUALS.has(input);
}

/**
 * Carry the mark of `from` over to its rebuilt copy `to`.
 *
 * @internal
 */
export function carryOwnerResidual<T extends ICondition>(from: ICondition, to: T) : T {
    if (from !== to && OWNER_RESIDUALS.has(from)) {
        OWNER_RESIDUALS.add(to);
    }

    return to;
}
