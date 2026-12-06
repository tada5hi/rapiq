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
    protected mountAsync : ((records: T[]) => Promise<T[]>) | undefined;

    /** @internal */
    protected evaluate : (<R>(fn: () => R) => R) | undefined;

    /** @internal */
    protected fieldsProjector : Projector<T> | undefined;

    constructor(ctx: CompiledQueryContext<T>) {
        this.predicate = ctx.predicate;
        this.comparator = ctx.comparator;
        this.projector = ctx.projector;
        this.mount = ctx.mount;
        this.mountAsync = ctx.mountAsync;
        this.evaluate = ctx.evaluate;
        this.fieldsProjector = ctx.mount ? ctx.fieldsProjector : ctx.projector;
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
     * its records are never mutated. A key resolver fetching or
     * mounting asynchronously (a remote source) is refused
     * (`featureUnsupported('key-resolver:async-mount')`) once its fetch
     * or mount answered with a Promise, so the call has started: use
     * {@link applyAsync}.
     */
    apply(data: T[]) : ApplyOutput<T> {
        const { records, total } = this.select(data);

        // the key resolvers load once for the whole page.
        return this.project(this.mount ? this.mount(records) : records, total);
    }

    /**
     * Apply the whole query like {@link apply}, awaiting the key
     * resolvers: one load after the other, each fetch and mount awaited
     * before the next load fetches. The filters stay synchronous.
     */
    async applyAsync(data: T[]) : Promise<ApplyOutput<T>> {
        const { records, total } = this.select(data);

        // the key resolvers load once for the whole page.
        return this.project(this.mountAsync ? await this.mountAsync(records) : records, total);
    }

    /**
     * Filter, sort and paginate `data`: the page and the number of
     * matching records.
     *
     * @internal
     */
    protected select(data: T[]) : { records: T[], total: number } {
        // the key resolvers read their rows once for the whole pass.
        let output = this.evaluate ?
            this.evaluate(() => data.filter((item) => this.predicate(item))) :
            data.filter((item) => this.predicate(item));

        const total = output.length;

        if (this.comparator) {
            output.sort(this.comparator);
        }

        output = this.slicer(output);

        return { records: output, total };
    }

    /**
     * @internal
     */
    protected project(records: T[], total: number) : ApplyOutput<T> {
        return {
            data: this.fieldsProjector ? records.map(this.fieldsProjector) : records,
            total,
            pagination: { ...this.pagination },
        };
    }
}
