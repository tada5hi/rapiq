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
    KeyLoadRound,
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
 * of a round until its last load merged. A merge belongs to the round it
 * started in, also when its mount finishes after the next round
 * started; a round superseded that way, finishing while the current
 * round still merges, leaves its records to it, stripped with its own
 * after its last merge.
 *
 * `items` are the plan's own items: `merge` takes one of them (from
 * `items` or from the plan) and refuses any other with
 * `featureUnsupported('key-load:item')`.
 */
export class KeyLoadSet<
    LOAD extends KeyLoad = KeyLoad,
    RESOLVER extends KeyLoadMounter<LOAD> = KeyLoadMounter<LOAD>,
> {
    readonly items: KeyLoadPlanItem<LOAD, RESOLVER>[];

    protected appended: KeyLoadAppendedKey[];

    protected selected: KeyLoadSelectedKey[];

    protected dropped: WeakMap<ObjectLiteral, ObjectLiteral>;

    protected round: KeyLoadRound<LOAD, RESOLVER>;

    constructor(plan: KeyLoadPlan<LOAD, RESOLVER>) {
        this.items = [...plan.items];
        this.appended = plan.appended.map((item) => ({ ...item }));
        this.selected = plan.selected ?
            plan.selected.map((item) => ({ ...item })) :
            this.assumeSelected();
        this.dropped = new WeakMap();
        this.round = this.createRound();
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
        if (!this.items.includes(item)) {
            throw AdapterError.featureUnsupported(
                'key-load:item',
                'A load set merges only the items of its own plan.',
            );
        }

        if (this.round.merged.has(item)) {
            this.startRound();
        }

        const { round } = this;

        round.merged.add(item);

        const { load } = item;
        const output = item.resolver.mount(collectScopeRecords(records, load.scope), {
            load,
            rows,
            parentOf: (record) => readParentKey(record, load.parentKey, this.dropped),
            round: round.objects,
        });

        if (isPromiseLike(output)) {
            return Promise.resolve(output).then(() => this.settle(records, item, round));
        }

        this.settle(records, item, round);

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

        this.startRound();

        for (const item of this.items) {
            const ids = this.parentIds(records, item);
            const rows = ids.length > 0 ? await fetch(item, ids) : [];

            await this.merge(records, item, rows);
        }
    }

    /**
     * Count the merge of `item` as finished in the `round` it started in.
     */
    protected settle(
        records: ObjectLiteral[],
        item: KeyLoadPlanItem<LOAD, RESOLVER>,
        round: KeyLoadRound<LOAD, RESOLVER>,
    ) : void {
        round.pending.delete(item);

        // a caller builds the next load from the records' parent keys,
        // so only the last merge drops the appended ones.
        if (round.pending.size > 0) {
            return;
        }

        const output = [records, ...round.carried];

        round.carried = [];

        // a superseded round: the current one may still mount onto the
        // same records, so it strips them after its own last merge.
        if (round !== this.round && this.round.pending.size > 0) {
            this.round.carried.push(...output);

            return;
        }

        for (const entities of output) {
            this.strip(entities);
        }
    }

    protected startRound() : void {
        this.round = this.createRound();
    }

    protected createRound() : KeyLoadRound<LOAD, RESOLVER> {
        return {
            pending: new Set(this.items),
            merged: new Set(),
            objects: new WeakSet(),
            carried: [],
        };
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
