/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, isPromiseLike } from '@rapiq/core';
import type { MaybeAsync, ObjectLiteral } from '@rapiq/core';
import { readParentKey, restoreParentKey, stripParentKey } from './parent';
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
 * The loads of one record read (a {@link KeyLoadPlan}): the parent ids
 * each load reads for, the merge of its rows through the resolver it
 * came from (`IKeyResolver.mount` with a `KeyLoaded`), and the keys
 * appended to the selection only for the loads (parent keys, required
 * columns), removed once every load has merged, in whatever order. A
 * record keeps its parent id readable for a repeated merge after that.
 *
 * The merges up to a repeated one form a hydration round (`hydrate()`
 * is one): what two loads of a round mount onto one record adds up, a
 * later round replaces it. The appended keys stay on the records of a
 * round until its last load merged; a later round on the same records
 * puts them back for its mounts first.
 *
 * A merge failing (its rows rejecting, its mount throwing or
 * rejecting) strips the appended keys right away and leaves the load
 * to merge in the same round: a retry puts them back first.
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

    protected pending: Set<KeyLoadPlanItem<LOAD, RESOLVER>>;

    protected dropped: WeakMap<ObjectLiteral, ObjectLiteral>;

    protected merged: Set<KeyLoadPlanItem<LOAD, RESOLVER>>;

    protected round: WeakSet<ObjectLiteral>;

    protected mounting: boolean;

    protected hydrating: boolean;

    constructor(plan: KeyLoadPlan<LOAD, RESOLVER>) {
        this.items = [...plan.items];
        this.appended = plan.appended.map((item) => ({ ...item }));
        this.selected = plan.selected ?
            plan.selected.map((item) => ({ ...item })) :
            this.assumeSelected();
        this.pending = new Set(this.items);
        this.dropped = new WeakMap();
        this.merged = new Set();
        this.round = new WeakSet();
        this.mounting = false;
        this.hydrating = false;
    }

    /**
     * The distinct parent ids of the records of the load's scope reached
     * from the root `records`, null and undefined skipped; none for a
     * load without a parent key.
     */
    parentIds(records: ObjectLiteral[], item: KeyLoadPlanItem<LOAD, RESOLVER>) : unknown[] {
        const ids = new Set<unknown>();

        for (const record of collectScopeRecords(records, item.load.scope)) {
            const id = readParentKey(record, item.load.parentKey, this.dropped);

            if (id !== null && typeof id !== 'undefined') {
                ids.add(id);
            }
        }

        return [...ids];
    }

    /**
     * Mount the rows of a load (or the rows a Promise answers) onto the
     * records of its scope reached from the root `records`; the last
     * load to merge strips the appended keys. A Promise only when the
     * rows or the resolver's mount answer with one.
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

        if (this.merged.has(item)) {
            this.startRound();
        }

        // a later round, or a retry after a failed merge, reads what an
        // earlier strip removed.
        this.restore(records);

        const { load } = item;
        let output : MaybeAsync<void>;

        try {
            output = item.resolver.mount(collectScopeRecords(records, load.scope), {
                load,
                rows,
                parentOf: (record) => readParentKey(record, load.parentKey, this.dropped),
                round: this.round,
            });
        } catch (error) {
            this.strip(records);

            throw error;
        }

        if (isPromiseLike(output)) {
            this.mounting = true;

            // settled in the same callback, so no merge slips in between.
            return Promise.resolve(output).then(
                () => {
                    this.mounting = false;
                    this.settle(records, item);
                },
                (error: unknown) => {
                    this.mounting = false;
                    this.strip(records);

                    throw error;
                },
            );
        }

        this.settle(records, item);

        return undefined;
    }

    /**
     * Run every load as one hydration round: `fetch` reads the rows of
     * each for the parent ids of its scope (skipped without parent ids),
     * every read starting at once, and each load merges in plan order
     * once its rows and every earlier merge are done. A read or a merge
     * failing fails the call and strips the appended keys.
     */
    async hydrate(
        records: ObjectLiteral[],
        fetch: (item: KeyLoadPlanItem<LOAD, RESOLVER>, parentIds: unknown[]) => Promise<ObjectLiteral[]>,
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
            this.restore(records);

            const reads = this.items.map((item) => {
                const ids = this.parentIds(records, item);
                const read = ids.length > 0 ?
                    (async () => fetch(item, ids))() :
                    Promise.resolve([]);

                // a read failing after an earlier one failed the call is
                // not reported twice.
                read.catch(() => undefined);

                return read;
            });

            for (let i = 0; i < this.items.length; i++) {
                let rows : ObjectLiteral[];

                try {
                    rows = await reads[i] as ObjectLiteral[];
                } catch (error) {
                    this.strip(records);

                    throw error;
                }

                await this.mergeItem(records, this.items[i] as KeyLoadPlanItem<LOAD, RESOLVER>, rows);
            }
        } finally {
            this.hydrating = false;
        }
    }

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

    protected settle(records: ObjectLiteral[], item: KeyLoadPlanItem<LOAD, RESOLVER>) : void {
        this.merged.add(item);
        this.pending.delete(item);

        // a caller builds the next load from the records' parent keys,
        // so only the last merge drops the appended ones.
        if (this.pending.size === 0) {
            this.strip(records);
        }
    }

    protected startRound() : void {
        this.merged = new Set();
        this.pending = new Set(this.items);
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
                    stripParentKey(record, key, this.dropped);
                }
            }
        }
    }

    /**
     * Put each appended key an earlier strip removed back onto the
     * records of its scope.
     */
    protected restore(records: ObjectLiteral[]) : void {
        for (const { scope, key } of this.appended) {
            for (const record of collectScopeRecords(records, scope)) {
                restoreParentKey(record, key, this.dropped);
            }
        }
    }

    /**
     * The records a scope selecting `key` on its own reaches.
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
