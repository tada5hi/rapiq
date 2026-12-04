/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ApplyOutput,
    Comparator,
    Predicate,
    Projector,
    Slicer,
} from '../types';
import type { KeyValueGateApplier } from '../parameter';
import type { CompiledQueryContext } from './types';

export class CompiledQuery<T = Record<string, any>> {
    public readonly predicate : Predicate;

    public readonly comparator : Comparator<T> | undefined;

    public readonly projector : Projector<T> | undefined;

    public readonly pagination : { limit?: number, offset?: number };

    protected slicer : Slicer;

    /** @internal */
    protected mount : ((records: T[]) => T[]) | undefined;

    /** @internal */
    protected evaluate : (<R>(fn: () => R) => R) | undefined;

    /** @internal */
    protected keyValueGateApplier : KeyValueGateApplier<T> | undefined;

    /** @internal */
    protected fieldsProjector : Projector<T> | undefined;

    constructor(ctx: CompiledQueryContext<T>) {
        this.predicate = ctx.predicate;
        this.comparator = ctx.comparator;
        this.projector = ctx.projector;
        this.mount = ctx.mount;
        this.evaluate = ctx.evaluate;
        this.keyValueGateApplier = ctx.keyValueGateApplier;
        this.fieldsProjector = ctx.mount || ctx.keyValueGateApplier ? ctx.fieldsProjector : ctx.projector;
        this.slicer = ctx.slicer;
        this.pagination = ctx.pagination;
    }

    /**
     * Evaluate the filters parameter against a single input.
     */
    matches(input: unknown) : boolean {
        return this.evaluate ?
            this.evaluate(() => this.predicate(input)) :
            this.predicate(input);
    }

    /**
     * Apply the whole query to a collection: filter, sort, paginate,
     * mount the keys of the key resolvers, project. The input array and
     * its records are never mutated.
     */
    apply(data: T[]) : ApplyOutput<T> {
        // the key resolvers read their rows once for the whole pass.
        let output = this.evaluate ?
            this.evaluate(() => data.filter((item) => this.predicate(item))) :
            data.filter((item) => this.predicate(item));

        const total = output.length;

        if (this.comparator) {
            output.sort(this.comparator);
        }

        output = this.slicer(output);

        // the key resolvers load once for the whole page.
        if (this.mount) {
            output = this.mount(output);
        }

        // the key gates ask once for the whole page.
        if (this.keyValueGateApplier) {
            output = this.keyValueGateApplier.apply(output);
        }

        if (this.fieldsProjector) {
            output = output.map(this.fieldsProjector);
        }

        return {
            data: output,
            total,
            pagination: { ...this.pagination },
        };
    }
}
