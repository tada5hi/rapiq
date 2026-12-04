/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isCondition, isFilter, isFilters } from '../../../parameter';
import type { ICondition } from '../../../parameter';

/**
 * The preserved conditions the filters `validate` hook of an OWNER schema (a
 * schema reached through a relation, not the parse's root) attached to a
 * leaf, recorded for one parse. Filters validation records into it
 * (`FiltersValidationOptions.residuals`) and relation pruning reads it
 * (`pruneFiltersByRelations`): one that needs a rejected relation refuses
 * the client leaf that brought it (a parse error), while a root hook's residual
 * needing a rejected relation stays a server contradiction (`SchemaError`).
 *
 * Identity-keyed, so a rebuilt node must be re-recorded (`carry`); a
 * record that gets lost, or a parse that passes no set, falls back to the root
 * (server contradiction) verdict, never to a silent drop.
 */
export class FiltersResiduals {
    protected items = new WeakSet<ICondition>();

    /**
     * Record every preserved node of a replacement an owner hook returned,
     * except `leaf`, the judged leaf itself (and everything below it), which
     * the hook did not introduce.
     */
    mark(input: ICondition, leaf?: ICondition) : void {
        if (input === leaf) {
            return;
        }

        if (input.preserved === true) {
            this.items.add(input);
        }

        if (isFilters(input)) {
            for (const child of input.value) {
                this.mark(child, leaf);
            }

            return;
        }

        if (isFilter(input) && isCondition(input.value)) {
            this.mark(input.value, leaf);
        }
    }

    has(input: ICondition) : boolean {
        return this.items.has(input);
    }

    /**
     * Carry the record of `from` over to its rebuilt copy `to`.
     */
    carry<T extends ICondition>(from: ICondition, to: T) : T {
        if (from !== to && this.items.has(from)) {
            this.items.add(to);
        }

        return to;
    }
}
