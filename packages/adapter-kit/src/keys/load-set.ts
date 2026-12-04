/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, isPromiseLike } from '@rapiq/core';
import type { MaybeAsync, ObjectLiteral } from '@rapiq/core';
import { readParentKey, stripParentKey } from './parent';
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
 * came from (`IKeyResolver.mount` with a `KeyLoaded`), and the parent
 * keys appended to the selection only for the loads, removed once every
 * load has merged, in whatever order. A record keeps its parent id
 * readable for a repeated merge after that.
 *
 * The merges up to a repeated one form a hydration round (`hydrate()`
 * is one): what two loads of a round mount onto one record adds up, a
 * later round replaces it. The appended parent keys stay on the records
 * of a round until its last load merged.
 *
 * `items` are the plan's own items: `merge` takes one of them (from
 * `items` or from the plan) and refuses any other with
 * `featureUnsupported('key-load:item')`. The merges of one set run one
 * at a time: while an asynchronous mount of the set is unfinished, or
 * a `hydrate()` of it is running, a merge (and `hydrate()`) is refused
 * with `featureUnsupported('key-load:overlap')`.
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
     * from the root `records`, null and undefined skipped.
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
     * Mount the rows of a load onto the records of its scope reached
     * from the root `records`; the last load to merge strips the
     * appended parent keys. A Promise only when the resolver's mount
     * answers with one.
     */
    merge(records: ObjectLiteral[], item: KeyLoadPlanItem<LOAD, RESOLVER>, rows: ObjectLiteral[]) : MaybeAsync<void> {
        // a running hydrate() owns the set until it finished.
        this.assertNotHydrating();

        return this.mergeItem(records, item, rows);
    }

    protected mergeItem(records: ObjectLiteral[], item: KeyLoadPlanItem<LOAD, RESOLVER>, rows: ObjectLiteral[]) : MaybeAsync<void> {
        if (!this.items.includes(item)) {
            throw AdapterError.featureUnsupported(
                'key-load:item',
                'A load set merges only the items of its own plan.',
            );
        }

        this.assertIdle();

        if (this.merged.has(item)) {
            this.startRound();
        }

        this.merged.add(item);

        const { load } = item;
        const output = item.resolver.mount(collectScopeRecords(records, load.scope), {
            load,
            rows,
            parentOf: (record) => readParentKey(record, load.parentKey, this.dropped),
            round: this.round,
        });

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

                    throw error;
                },
            );
        }

        this.settle(records, item);

        return undefined;
    }

    /**
     * Run every load in order, `fetch` reading the rows of one for the
     * parent ids of its scope (skipped without parent ids), and merge
     * it before the next one starts, as one hydration round.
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

            for (const item of this.items) {
                const ids = this.parentIds(records, item);
                const rows = ids.length > 0 ? await fetch(item, ids) : [];

                await this.mergeItem(records, item, rows);
            }
        } finally {
            this.hydrating = false;
        }
    }

    /**
     * Refuse a merge while an asynchronous mount of the set is
     * unfinished: it still reads the appended parent keys of its round.
     */
    protected assertNotHydrating() : void {
        if (this.hydrating) {
            throw AdapterError.featureUnsupported(
                'key-load:overlap',
                'A load set hydrates one page at a time; a hydrate() of it is still running.',
            );
        }
    }

    protected assertIdle() : void {
        if (this.mounting) {
            throw AdapterError.featureUnsupported(
                'key-load:overlap',
                'A load set merges one load at a time; an asynchronous mount of it is still unfinished.',
            );
        }
    }

    protected settle(records: ObjectLiteral[], item: KeyLoadPlanItem<LOAD, RESOLVER>) : void {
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
     * Remove each appended parent key from the records of its scope. A
     * record is one object wherever it is reached: one a scope selecting
     * the key on its own reaches keeps it.
     */
    protected strip(records: ObjectLiteral[]) : void {
        for (const { scope, key } of this.appended) {
            const kept = new Set<ObjectLiteral>();

            for (const item of this.selected) {
                if (item.key !== key) {
                    continue;
                }

                for (const record of collectScopeRecords(records, item.scope)) {
                    kept.add(record);
                }
            }

            for (const record of collectScopeRecords(records, scope)) {
                if (!kept.has(record)) {
                    stripParentKey(record, key, this.dropped);
                }
            }
        }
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
