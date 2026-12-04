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
import type { KeyValueMounter } from '../key-value';
import type { KeyValueGateApplier } from '../parameter';
import type { CompiledQueryContext } from './types';

export class CompiledQuery<T = Record<string, any>> {
    public readonly predicate : Predicate;

    public readonly comparator : Comparator<T> | undefined;

    public readonly projector : Projector<T> | undefined;

    public readonly pagination : { limit?: number, offset?: number };

    protected slicer : Slicer;

    /** @internal */
    protected keyValueGateApplier : KeyValueGateApplier<T> | undefined;

    /** @internal */
    protected keyValueMounter : KeyValueMounter<T> | undefined;

    /** @internal */
    protected fieldsProjector : Projector<T> | undefined;

    constructor(ctx: CompiledQueryContext<T>) {
        this.predicate = ctx.predicate;
        this.comparator = ctx.comparator;
        this.projector = ctx.projector;
        this.keyValueGateApplier = ctx.keyValueGateApplier;
        this.keyValueMounter = ctx.keyValueMounter;
        this.fieldsProjector = ctx.keyValueGateApplier || ctx.keyValueMounter ? ctx.fieldsProjector : ctx.projector;
        this.slicer = ctx.slicer;
        this.pagination = ctx.pagination;
    }

    /**
     * Evaluate the filters parameter against a single input.
     */
    matches(input: unknown) : boolean {
        return this.predicate(input);
    }

    /**
     * Apply the whole query to a collection:
     * filter, sort, paginate, mount key-value sources, project. The
     * input array and its records are never mutated. A key gate must
     * answer synchronously (see `applyAsync`).
     */
    apply(data: T[]) : ApplyOutput<T> {
        const [page, total] = this.select(data);
        let output = page;

        if (this.keyValueMounter) {
            output = this.keyValueMounter.mount(output);
        }

        // the key gates ask once for the whole page.
        if (this.keyValueGateApplier) {
            output = this.keyValueGateApplier.apply(output);
        }

        return this.complete(output, total);
    }

    /**
     * `apply`, awaiting a key gate that answers with a Promise.
     */
    async applyAsync(data: T[]) : Promise<ApplyOutput<T>> {
        const [page, total] = this.select(data);
        let output = page;

        if (this.keyValueMounter) {
            output = await this.keyValueMounter.mountAsync(output);
        }

        if (this.keyValueGateApplier) {
            output = await this.keyValueGateApplier.applyAsync(output);
        }

        return this.complete(output, total);
    }

    /**
     * Filter, sort and paginate: the page and the total.
     *
     * @internal
     */
    protected select(data: T[]) : [T[], number] {
        const output = data.filter((item) => this.predicate(item));
        const total = output.length;

        if (this.comparator) {
            output.sort(this.comparator);
        }

        return [this.slicer(output), total];
    }

    /**
     * Project the page.
     *
     * @internal
     */
    protected complete(data: T[], total: number) : ApplyOutput<T> {
        return {
            data: this.fieldsProjector ? data.map(this.fieldsProjector) : data,
            total,
            pagination: { ...this.pagination },
        };
    }
}
