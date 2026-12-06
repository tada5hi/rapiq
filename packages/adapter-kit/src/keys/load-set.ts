/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, isPromiseLike } from '@rapiq/core';
import type { MaybeAsync, ObjectLiteral } from '@rapiq/core';
import {
    ReferenceIndex,
    readLoadKey,
    restoreKey,
    stripKey,
} from './reference';
import { collectScopeRecords } from './scope';
import type {
    KeyLoad,
    KeyLoadAppendedKey,
    KeyLoadMounter,
    KeyLoadPlan,
    KeyLoadPlanItem,
    KeyLoadSelectedKey,
} from './types';

/**
 * The loads of one record read (a {@link KeyLoadPlan}): the references
 * each load reads for, the merge of its rows through the resolver it
 * came from (`IKeyResolver.mount` with a `KeyLoaded`), and the keys
 * appended to the selection only for the loads (references, required
 * columns). Every merge puts the appended keys back onto the records
 * for its mount and removes them again afterwards, whether the mount
 * succeeded or failed; `referenceIds` and `KeyLoaded.referenceOf` read a
 * removed reference all the same.
 *
 * The merges up to a repeated one form a hydration round (`hydrate()`
 * is one): what two loads of a round mount onto one record adds up, a
 * later round replaces it. A merge failing (its rows rejecting, its
 * mount throwing or rejecting) leaves the round as it was before that
 * merge, a repeated load's included: the next merge of another load
 * joins it, and the repeated load starts the next round again when it
 * merges next.
 *
 * `items` are the plan's own items: `merge` takes one of them (from
 * `items` or from the plan) and refuses any other with
 * `featureUnsupported('key-load:item')`. The merges of one set run one
 * at a time: while a merge of the set is unfinished (its rows or its
 * mount pending), or a `hydrate()` of it is running, a merge (and
 * `hydrate()`) is refused with `featureUnsupported('key-load:overlap')`.
 */
export class KeyLoadSet<
    LOAD extends KeyLoad = KeyLoad,
    RESOLVER extends KeyLoadMounter<LOAD> = KeyLoadMounter<LOAD>,
> {
    readonly items: KeyLoadPlanItem<LOAD, RESOLVER>[];

    protected appended: KeyLoadAppendedKey[];

    protected selected: KeyLoadSelectedKey[];

    protected dropped: WeakMap<ObjectLiteral, ObjectLiteral>;

    protected merged: Set<KeyLoadPlanItem<LOAD, RESOLVER>>;

    protected round: WeakSet<ObjectLiteral>;

    /**
     * Per item, the references of its records: one reference per
     * distinct value or combination for the life of the set.
     *
     * @internal
     */
    protected references: Map<KeyLoadPlanItem<LOAD, RESOLVER>, ReferenceIndex>;

    protected mounting: boolean;

    protected hydrating: boolean;

    constructor(plan: KeyLoadPlan<LOAD, RESOLVER>) {
        this.items = [...plan.items];
        this.appended = plan.appended.map((item) => ({ ...item }));
        this.selected = plan.selected ?
            plan.selected.map((item) => ({ ...item })) :
            this.assumeSelected();
        this.dropped = new WeakMap();
        this.merged = new Set();
        this.round = new WeakSet();
        this.references = new Map(this.items.map((item) => [
            item,
            new ReferenceIndex(item.load.reference, (record, key) => readLoadKey(record, key, this.dropped)),
        ]));
        this.mounting = false;
        this.hydrating = false;
    }

    /**
     * The distinct references of the records of the load's scope reached
     * from the root `records`, null and undefined skipped; none for a
     * load without a reference. For a reference of several columns, one
     * object per distinct combination, the same for every read of the
     * set: the merge of the load hands its mount these very objects
     * through `KeyLoaded.referenceOf`, whichever reads are outstanding and
     * in whatever order they merge. An item the plan does not hold is
     * refused (`key-load:item`).
     */
    referenceIds(records: ObjectLiteral[], item: KeyLoadPlanItem<LOAD, RESOLVER>) : unknown[] {
        this.assertItem(item);

        return this.referenceIndex(item).collect(collectScopeRecords(records, item.load.scope));
    }

    /**
     * Mount the rows of a load (or the rows a Promise answers) onto the
     * records of its scope reached from the root `records`, the appended
     * keys put back for the mount and removed again after it. A Promise
     * only when the rows or the resolver's mount answer with one.
     */
    merge(
        records: ObjectLiteral[],
        item: KeyLoadPlanItem<LOAD, RESOLVER>,
        rows: MaybeAsync<ObjectLiteral[]>,
    ) : MaybeAsync<void> {
        // a running hydrate() owns the set until it finished.
        this.assertNotHydrating();

        if (!isPromiseLike(rows)) {
            return this.mergeItem(records, item, rows);
        }

        this.assertItem(item);
        this.assertIdle();
        this.mounting = true;

        // settled in the same callback, so no merge slips in between.
        return Promise.resolve(rows).then(
            (value) => {
                this.mounting = false;

                return this.mergeItem(records, item, value);
            },
            (error: unknown) => {
                this.mounting = false;
                this.strip(records);

                throw error;
            },
        );
    }

    protected mergeItem(records: ObjectLiteral[], item: KeyLoadPlanItem<LOAD, RESOLVER>, rows: ObjectLiteral[]) : MaybeAsync<void> {
        this.assertItem(item);
        this.assertIdle();

        // a failed merge leaves the round as it was.
        const { merged, round } = this;
        const fail = (error: unknown) => {
            this.merged = merged;
            this.round = round;
            this.strip(records);

            throw error;
        };

        if (this.merged.has(item)) {
            this.startRound();
        }

        // the mount reads what an earlier merge stripped.
        this.restore(records);

        const { load } = item;
        let output : MaybeAsync<void>;

        try {
            output = item.resolver.mount(collectScopeRecords(records, load.scope), {
                load,
                rows,
                referenceOf: (record) => this.referenceIndex(item).of(record),
                round: this.round,
            });
        } catch (error) {
            return fail(error);
        }

        if (isPromiseLike(output)) {
            this.mounting = true;

            // settled in the same callback, so no merge slips in between.
            return Promise.resolve(output).then(
                () => {
                    this.mounting = false;
                    this.merged.add(item);
                    this.strip(records);
                },
                (error: unknown) => {
                    this.mounting = false;

                    return fail(error);
                },
            );
        }

        this.merged.add(item);
        this.strip(records);

        return undefined;
    }

    /**
     * Run every load as one hydration round, in plan order: `fetch`
     * reads the rows of a load for the references of its scope once every
     * earlier load merged (skipped without references), then the load
     * merges. A reference refused, a read or a merge failing fails the
     * call, the appended keys removed.
     */
    async hydrate(
        records: ObjectLiteral[],
        fetch: (item: KeyLoadPlanItem<LOAD, RESOLVER>, referenceIds: unknown[]) => Promise<ObjectLiteral[]>,
    ) : Promise<void> {
        if (records.length === 0) {
            return;
        }

        if (this.items.length === 0) {
            this.strip(records);

            return;
        }

        // before the round starts, so an unfinished mount or a running
        // hydrate() keeps its own.
        this.assertNotHydrating();
        this.assertIdle();
        this.hydrating = true;

        try {
            this.startRound();

            for (const item of this.items) {
                let rows : ObjectLiteral[];

                try {
                    const ids = this.referenceIds(records, item);

                    rows = ids.length > 0 ? await fetch(item, ids) : [];
                } catch (error) {
                    this.strip(records);

                    throw error;
                }

                await this.mergeItem(records, item, rows);
            }
        } finally {
            this.hydrating = false;
        }
    }

    /**
     * Refuse an item the plan does not hold.
     *
     * @internal
     */
    protected assertItem(item: KeyLoadPlanItem<LOAD, RESOLVER>) : void {
        if (!this.items.includes(item)) {
            throw AdapterError.featureUnsupported(
                'key-load:item',
                'A load set merges only the items of its own plan.',
            );
        }
    }

    /**
     * Refuse a merge while a hydrate() of the set is running.
     */
    protected assertNotHydrating() : void {
        if (this.hydrating) {
            throw AdapterError.featureUnsupported(
                'key-load:overlap',
                'A load set hydrates one page at a time; a hydrate() of it is still running.',
            );
        }
    }

    /**
     * Refuse a merge while another merge of the set is unfinished: it
     * still reads the appended keys of its round.
     */
    protected assertIdle() : void {
        if (this.mounting) {
            throw AdapterError.featureUnsupported(
                'key-load:overlap',
                'A load set merges one load at a time; a merge of it is still unfinished.',
            );
        }
    }

    /**
     * The references of the records of an item of the plan.
     *
     * @internal
     */
    protected referenceIndex(item: KeyLoadPlanItem<LOAD, RESOLVER>) : ReferenceIndex {
        return this.references.get(item)!;
    }

    protected startRound() : void {
        this.merged = new Set();
        this.round = new WeakSet();
    }

    /**
     * Remove each appended key from the records of its scope. A record
     * is one object wherever it is reached: one a scope selecting the
     * key on its own reaches keeps it.
     */
    protected strip(records: ObjectLiteral[]) : void {
        for (const { scope, key } of this.appended) {
            const kept = this.collectKept(records, key);

            for (const record of collectScopeRecords(records, scope)) {
                if (!kept.has(record)) {
                    stripKey(record, key, this.dropped);
                }
            }
        }
    }

    /**
     * Put each appended key an earlier strip removed back onto the
     * records of its scope.
     *
     * @internal
     */
    protected restore(records: ObjectLiteral[]) : void {
        for (const { scope, key } of this.appended) {
            for (const record of collectScopeRecords(records, scope)) {
                restoreKey(record, key, this.dropped);
            }
        }
    }

    /**
     * The records a scope selecting `key` on its own reaches.
     *
     * @internal
     */
    protected collectKept(records: ObjectLiteral[], key: string) : Set<ObjectLiteral> {
        const kept = new Set<ObjectLiteral>();

        for (const item of this.selected) {
            if (item.key !== key) {
                continue;
            }

            for (const record of collectScopeRecords(records, item.scope)) {
                kept.add(record);
            }
        }

        return kept;
    }

    /**
     * The selecting scopes of a plan naming none: the root and the scope
     * of each load or append, for every appended key it did not append.
     */
    protected assumeSelected() : KeyLoadSelectedKey[] {
        const scopes = new Set([
            '',
            ...this.items.map((item) => item.load.scope),
            ...this.appended.map((item) => item.scope),
        ]);
        const keys = new Set(this.appended.map((item) => item.key));
        const output : KeyLoadSelectedKey[] = [];

        for (const key of keys) {
            for (const scope of scopes) {
                const selects = this.appended.every((item) => item.scope !== scope || item.key !== key);

                if (selects) {
                    output.push({ scope, key });
                }
            }
        }

        return output;
    }
}
