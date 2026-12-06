/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoad, ObjectLiteral } from '@rapiq/core';
import type { KeyLoadMounter, KeyLoadPlanItem } from '../../../src';
import {
    KeyLoadSet,
    ReferenceIndex,
    assertKeyLoad,
    collectLoadKeys,
    collectPathRecords,
    normalizeReference,
    removePathKeys,
} from '../../../src';
import { readLoadKey, restoreKey, stripKey } from '../../../src/keys/reference';
import { expectFeature } from '../key-value/utils';

type Item = KeyLoadPlanItem<KeyLoad, KeyLoadMounter>;

/**
 * A load at `path` whose mount counts the rows of each record.
 */
function item(path: string, reference: string, log: string[]) : Item {
    return {
        load: { reference },
        path,
        resolver: {
            mount: (entities, { rows, referenceOf }) => {
                for (const entity of entities) {
                    entity[`${path || 'root'}Rows`] = rows.filter((row) => row.parent === referenceOf(entity)).length;
                }

                log.push(path);
            },
        },
    };
}

describe('src/keys', () => {
    describe('references', () => {
        it('strips a reference column and reads it back for a later load', () => {
            const dropped = new WeakMap<ObjectLiteral, ObjectLiteral>();
            const record : ObjectLiteral = { id: 1, user_id: 7 };

            stripKey(record, 'user_id', dropped);

            expect(record).toEqual({ id: 1 });
            expect(readLoadKey(record, 'user_id', dropped)).toEqual(7);
            expect(readLoadKey({ user_id: undefined }, 'user_id', dropped)).toBeUndefined();
            // an inherited member is no reference of the record.
            expect(readLoadKey({}, 'toString', dropped)).toBeUndefined();
        });

        it('strips a key of an embedded by its path, the emptied embedded with it, and puts both back', () => {
            const dropped = new WeakMap<ObjectLiteral, ObjectLiteral>();
            const record : ObjectLiteral = { identity: { id: 'b1' }, profile: { id: 7, name: 'x' } };

            stripKey(record, 'identity.id', dropped);
            stripKey(record, 'profile.id', dropped);

            // an embedded holding another value stays.
            expect(record).toEqual({ profile: { name: 'x' } });
            expect(readLoadKey(record, 'identity.id', dropped)).toEqual('b1');

            restoreKey(record, 'identity.id', dropped);
            restoreKey(record, 'profile.id', dropped);

            expect(record).toEqual({ identity: { id: 'b1' }, profile: { id: 7, name: 'x' } });
        });

        it('normalizes a reference: a numeric or binary key meets its string form, a date its equal, an object only itself', () => {
            expect(normalizeReference(7)).toEqual(normalizeReference('7'));
            expect(normalizeReference(7n)).toEqual(normalizeReference('7'));
            expect(normalizeReference(new Uint8Array([1, 171]))).toEqual(normalizeReference('01ab'));
            expect(normalizeReference(new Date(0))).toEqual(normalizeReference(new Date(0)));
            expect(normalizeReference(new Date(0))).not.toEqual(normalizeReference(new Date(0).toISOString()));
            expect(normalizeReference(true)).not.toEqual(normalizeReference('true'));

            const record = { id: 1 };

            expect(normalizeReference(record)).toBe(record);
        });
    });

    describe('collectPathRecords', () => {
        it('answers the root records for the root path', () => {
            const records = [{ id: 1 }, null as unknown as ObjectLiteral];

            expect(collectPathRecords(records, '')).toEqual([{ id: 1 }]);
        });

        it('walks to-one and to-many relations, skipping a missing one', () => {
            const realm = { id: 9 };
            const records : ObjectLiteral[] = [
                {
                    id: 1,
                    user: { id: 7, realm },
                    users: [{ id: 7 }, { id: 8 }, 'x'],
                },
                { id: 2, user: null },
                { id: 3, user: { id: 8, realm } },
            ];

            expect(collectPathRecords(records, 'user').map((record) => record.id)).toEqual([7, 8]);
            expect(collectPathRecords(records, 'users').map((record) => record.id)).toEqual([7, 8]);
            expect(collectPathRecords(records, 'user.realm')).toEqual([realm]);
        });
    });

    describe('removePathKeys', () => {
        it('removes each key from the records at its path', () => {
            const records : ObjectLiteral[] = [
                {
                    id: 1, 
                    age: 18, 
                    items: [{ id: 3, kind: 'a' }], 
                },
                {
                    id: 2, 
                    age: 60, 
                    items: [], 
                },
            ];

            removePathKeys(records, [{ path: '', name: 'age' }, { path: 'items', name: 'kind' }]);

            expect(records).toEqual([{ id: 1, items: [{ id: 3 }] }, { id: 2, items: [] }]);
        });
    });

    describe('KeyLoadSet', () => {
        it('reads the references at each path and strips the appended keys after every merge', () => {
            const log : string[] = [];
            const root = item('', 'id', log);
            const user = item('user', 'uid', log);
            const set = new KeyLoadSet({
                items: [root, user],
                appended: [{ path: '', key: 'id' }, { path: 'user', key: 'uid' }],
            });
            const [rootItem, userItem] = set.items as [Item, Item];
            const records : ObjectLiteral[] = [{ id: 1, user: { uid: 7 } }, { id: 2, user: { uid: 7 } }, { id: null }];

            expect(set.referenceIds(records, rootItem)).toEqual([1, 2]);
            expect(set.referenceIds(records, userItem)).toEqual([7]);

            set.merge(records, userItem, [{ parent: 7 }]);

            expect(records[0]).toEqual({ user: { userRows: 1 } });
            // the next load still finds the references on the stripped records.
            expect(set.referenceIds(records, rootItem)).toEqual([1, 2]);

            set.merge(records, rootItem, [{ parent: 1 }]);

            expect(records[0]).toEqual({ rootRows: 1, user: { userRows: 1 } });
            // a repeated load still finds the references.
            expect(set.referenceIds(records, rootItem)).toEqual([1, 2]);
            expect(log).toEqual(['user', '']);
        });

        it('strips the appended keys again when a load repeats after a finished round', () => {
            const seen : unknown[] = [];
            const watch = (path: string) : Item => ({
                load: { reference: 'id' },
                path,
                resolver: {
                    mount: (entities) => {
                        seen.push(entities.map((entity) => entity.id));
                    },
                },
            });
            const set = new KeyLoadSet({ items: [watch(''), watch('')], appended: [{ path: '', key: 'id' }] });
            const [first, second] = set.items as [Item, Item];
            const records : ObjectLiteral[] = [{ id: 1, name: 'a' }];

            set.merge(records, first, []);
            set.merge(records, second, []);
            // the first load again, after the round finished.
            set.merge(records, first, []);

            // each mount read the reference, and no merge left it behind.
            expect(seen).toEqual([[1], [1], [1]]);
            expect(records).toEqual([{ name: 'a' }]);
        });

        it('restores a stored column named like an inherited member for every merge', () => {
            const seen : unknown[] = [];
            const read = () : Item => ({
                load: { requires: ['toString'] },
                path: '',
                resolver: {
                    mount: (entities) => {
                        seen.push(entities.map((entity) => entity.toString));
                    },
                },
            });
            const set = new KeyLoadSet({ items: [read(), read()], appended: [{ path: '', key: 'toString' }] });
            const [first, second] = set.items as [Item, Item];
            const records : ObjectLiteral[] = [{ id: 1, toString: 'stored' }];

            set.merge(records, first, []);
            set.merge(records, second, []);
            // the first load again, in the next round.
            set.merge(records, first, []);

            expect(seen).toEqual([['stored'], ['stored'], ['stored']]);
            expect(records).toEqual([{ id: 1 }]);
            expect(Object.hasOwn(records[0]!, 'toString')).toBe(false);
        });

        it('leaves the round as it was when a repeated merge fails, however it fails', async () => {
            const observe = async (failure: 'rows' | 'throw' | 'rejection') => {
                let failing = false;
                const seen : boolean[] = [];
                const set = new KeyLoadSet({
                    items: [
                        {
                            load: {},
                            path: '',
                            resolver: {
                                mount: (entities, { round }) => {
                                    if (failing && failure === 'throw') {
                                        throw new Error('failed');
                                    }

                                    if (failing && failure === 'rejection') {
                                        return Promise.reject(new Error('failed'));
                                    }

                                    entities.forEach((entity) => round!.add(entity));

                                    return undefined;
                                },
                            },
                        },
                        {
                            load: {},
                            path: '',
                            resolver: {
                                mount: (entities, { round }) => {
                                    seen.push(...entities.map((entity) => round!.has(entity)));
                                },
                            },
                        },
                    ],
                    appended: [],
                });
                const [first, second] = set.items as [Item, Item];
                const records : ObjectLiteral[] = [{ id: 1 }];

                set.merge(records, first, []);

                // the first load again: its rows reject, or its mount fails.
                failing = true;

                await expect(async () => set.merge(
                    records,
                    first,
                    failure === 'rows' ? Promise.reject(new Error('failed')) : [],
                )).rejects.toThrow('failed');

                set.merge(records, second, []);

                return seen;
            };

            // the second load merges in the round of the first one's last merge.
            expect(await observe('rows')).toEqual([true]);
            expect(await observe('throw')).toEqual([true]);
            expect(await observe('rejection')).toEqual([true]);
        });

        it('keeps an appended key on a shared record a selecting path reaches, across repeated merges', () => {
            // `shared` is a root record (which selected `id`) and the
            // user of another root record (whose selection appended it).
            const shared : ObjectLiteral = { id: 2 };
            const records : ObjectLiteral[] = [{ id: 1, user: { id: 3 } }, { id: 4, user: shared }, shared];
            const set = new KeyLoadSet({
                items: [item('', 'id', []), item('user', 'id', [])],
                appended: [{ path: 'user', key: 'id' }],
            });
            const [root, user] = set.items as [Item, Item];

            set.merge(records, user, [{ parent: 2 }, { parent: 3 }]);
            set.merge(records, root, []);
            set.merge(records, user, [{ parent: 3 }]);

            expect(shared).toEqual({
                id: 2,
                rootRows: 0,
                userRows: 0,
            });
            expect(records[0]).toEqual({
                id: 1,
                rootRows: 0,
                user: { userRows: 1 },
            });
            expect(set.referenceIds(records, user)).toEqual([3, 2]);
        });

        it('strips the appended keys when a later load fails, and restores them for its retry', () => {
            const seen : unknown[] = [];
            let fail = true;
            const flaky : Item = {
                load: {},
                path: '',
                resolver: {
                    mount: (entities) => {
                        seen.push(entities.map((entity) => entity.code));

                        if (fail) {
                            throw new Error('mount failed');
                        }
                    },
                },
            };
            const set = new KeyLoadSet({
                items: [item('', 'id', []), flaky],
                appended: [{ path: '', key: 'id' }, { path: '', key: 'code' }],
            });
            const [root] = set.items as [Item, Item];
            const records : ObjectLiteral[] = [{
                id: 1,
                code: 'a',
                name: 'x',
            }];

            set.merge(records, root, [{ parent: 1 }]);
            expect(() => set.merge(records, flaky, [])).toThrow('mount failed');
            expect(records).toEqual([{ name: 'x', rootRows: 1 }]);

            fail = false;
            set.merge(records, flaky, []);

            // the retry read the column every merge stripped.
            expect(seen).toEqual([['a'], ['a']]);
            expect(records).toEqual([{ name: 'x', rootRows: 1 }]);
            expect(set.referenceIds(records, root)).toEqual([1]);
        });

        it('keeps an appended key on a record a path reaches that selected it', async () => {
            // `shared` is a root record (which selected `id`) and the
            // user of another root record (whose selection appended it).
            const shared : ObjectLiteral = { id: 2 };
            const records : ObjectLiteral[] = [{ id: 1, user: { id: 3 } }, { id: 4, user: shared }, shared];
            const set = new KeyLoadSet({
                items: [item('', 'id', []), item('user', 'id', [])],
                appended: [{ path: 'user', key: 'id' }],
            });

            await set.hydrate(records, async () => []);

            expect(shared.id).toEqual(2);
            expect(records[0]).toEqual({
                id: 1, 
                rootRows: 0, 
                user: { userRows: 0 }, 
            });
        });

        it('keeps an appended key on a record a selecting path without a load reaches', async () => {
            // `shared` is the user (whose selection appended `id` for
            // the load) and the actor (whose selection read `id` and
            // needs no load) of one record.
            const shared : ObjectLiteral = { id: 7 };
            const records : ObjectLiteral[] = [{ user: shared, actor: shared }, { user: { id: 8 } }];
            const set = new KeyLoadSet({
                items: [item('user', 'id', [])],
                appended: [{ path: 'user', key: 'id' }],
                selected: [{ path: 'actor', key: 'id' }],
            });

            await set.hydrate(records, async () => []);

            expect(records[0]!.actor).toEqual({ id: 7, userRows: 0 });
            expect(records[1]).toEqual({ user: { userRows: 0 } });
        });

        it('counts only the paths the plan names as selecting a key, once it names them', async () => {
            // `shared` is a root record and the user of another one; the
            // root selection lacks `id`, so the user's append is
            // stripped from it too.
            const shared : ObjectLiteral = { id: 2 };
            const records : ObjectLiteral[] = [{ name: 'a', user: shared }, shared];
            const set = new KeyLoadSet({
                items: [item('user', 'id', [])],
                appended: [{ path: 'user', key: 'id' }],
                selected: [],
            });

            await set.hydrate(records, async () => []);

            expect(shared).toEqual({ userRows: 0 });
        });

        it('hydrates load by load, skipping a load without references', async () => {
            const log : string[] = [];
            const set = new KeyLoadSet({
                items: [item('', 'id', log), item('user', 'uid', log)],
                appended: [{ path: '', key: 'id' }],
            });
            const records : ObjectLiteral[] = [{ id: 1 }];
            const fetched : unknown[][] = [];

            await set.hydrate(records, async (_item, ids) => {
                fetched.push(ids);

                return [{ parent: 1 }];
            });

            expect(fetched).toEqual([[1]]);
            expect(records).toEqual([{ rootRows: 1 }]);
            expect(log).toEqual(['', 'user']);

            await expect(new KeyLoadSet({ items: [item('', 'id', log)], appended: [] }).hydrate([], async () => [])).resolves.toBeUndefined();
        });

        it('merges an item of its plan, and refuses an item it does not hold', () => {
            const log : string[] = [];
            const root = item('', 'id', log);
            const set = new KeyLoadSet({ items: [root], appended: [{ path: '', key: 'id' }] });
            const records : ObjectLiteral[] = [{ id: 1 }];

            expect(set.items).toEqual([root]);

            set.merge(records, root, [{ parent: 1 }]);

            // the last merge stripped the appended key.
            expect(records).toEqual([{ rootRows: 1 }]);

            expectFeature(() => set.merge(records, item('', 'id', log), []), 'key-load:item');
        });

        it('restores the appended keys for each mount of a later round', async () => {
            const seen : unknown[] = [];
            const watch : Item = {
                load: { reference: 'id' },
                path: '',
                resolver: {
                    mount: (entities) => {
                        seen.push(entities.map((entity) => entity.id));
                    },
                },
            };
            const set = new KeyLoadSet({
                items: [item('', 'id', []), watch],
                appended: [{ path: '', key: 'id' }],
            });

            await set.hydrate([{ id: 1 }], async () => []);

            // the next page, read through the same plan.
            const page : ObjectLiteral[] = [{ id: 2 }];

            await set.hydrate(page, async () => []);

            expect(seen).toEqual([[1], [2]]);
            expect(page).toEqual([{ rootRows: 0 }]);
        });

        it('settles after an asynchronous mount', async () => {
            const set = new KeyLoadSet({
                items: [{
                    load: { reference: 'id' },
                    path: '',
                    resolver: { mount: async () => undefined },
                }],
                appended: [{ path: '', key: 'id' }],
            });
            const records : ObjectLiteral[] = [{ id: 1, name: 'a' }];
            const output = set.merge(records, set.items[0]!, []);

            expect(records).toEqual([{ id: 1, name: 'a' }]);
            await output;
            expect(records).toEqual([{ name: 'a' }]);
        });

        /**
         * A load set of one root load whose mount records the `id` each
         * record carries once `release()` lets it finish.
         */
        function deferred() {
            const releases : (() => void)[] = [];
            const seen : unknown[] = [];
            const set = new KeyLoadSet({
                items: [{
                    load: { reference: 'id' },
                    path: '',
                    resolver: {
                        mount: (entities) => new Promise<void>((resolve) => {
                            releases.push(() => {
                                seen.push(entities.map((entity) => entity.id));
                                resolve();
                            });
                        }),
                    },
                }],
                appended: [{ path: '', key: 'id' }],
            });

            return {
                set,
                seen,
                release: (index: number) => releases[index]!(),
            };
        }

        it('refuses a merge while an asynchronous mount of the set is unfinished', async () => {
            const {
                set,
                seen,
                release,
            } = deferred();
            const records : ObjectLiteral[] = [{ id: 1, name: 'a' }];

            const first = set.merge(records, set.items[0]!, []);

            expectFeature(() => set.merge(records, set.items[0]!, []), 'key-load:overlap');
            // hydrate() is refused before it fetches.
            await expect(set.hydrate(records, async () => expect.unreachable()))
                .rejects.toMatchObject({ feature: 'key-load:overlap' });

            release(0);
            await first;

            // the first mount still read the reference, then stripped it.
            expect(seen).toEqual([[1]]);
            expect(records).toEqual([{ name: 'a' }]);
        });

        it('refuses a merge or a second hydrate while a hydrate of the set runs', async () => {
            const set = new KeyLoadSet({
                items: [{
                    load: { reference: 'id' },
                    path: '',
                    resolver: { mount: () => undefined },
                }],
                appended: [],
            });
            const records : ObjectLiteral[] = [{ id: 1 }];
            const { promise: fetched, resolve: releaseFetch } = Promise.withResolvers<ObjectLiteral[]>();

            const running = set.hydrate(records, () => fetched);

            expectFeature(() => set.merge(records, set.items[0]!, []), 'key-load:overlap');
            await expect(set.hydrate(records, async () => expect.unreachable()))
                .rejects.toMatchObject({ feature: 'key-load:overlap' });

            releaseFetch([]);
            await running;

            // the set is free again once the hydrate finished.
            await expect(set.hydrate(records, async () => [])).resolves.toBeUndefined();
        });

        it('merges again in the next round once the asynchronous mount finished', async () => {
            const {
                set,
                seen,
                release,
            } = deferred();
            const page : ObjectLiteral[] = [{ id: 1 }];
            const next : ObjectLiteral[] = [{ id: 2 }];

            const first = set.merge(page, set.items[0]!, []);

            release(0);
            await first;

            const second = set.merge(next, set.items[0]!, []);

            release(1);
            await second;

            expect(seen).toEqual([[1], [2]]);
            expect(page).toEqual([{}]);
            expect(next).toEqual([{}]);
        });

        it('mounts a load without a reference with no rows, never reading it', async () => {
            const mounted : unknown[] = [];
            const computed : Item = {
                load: {},
                path: '',
                resolver: {
                    mount: (entities, { rows, referenceOf }) => {
                        mounted.push(rows, entities.map((entity) => referenceOf(entity)));

                        for (const entity of entities) {
                            entity.label = `#${entity.code}`;
                        }
                    },
                },
            };
            const set = new KeyLoadSet({ items: [computed], appended: [{ path: '', key: 'code' }] });
            const records : ObjectLiteral[] = [{ id: 1, code: 'a' }];

            expect(set.referenceIds(records, computed)).toEqual([]);

            await set.hydrate(records, async () => expect.unreachable());

            expect(mounted).toEqual([[], [undefined]]);
            // the column the mount read is dropped after the last load.
            expect(records).toEqual([{ id: 1, label: '#a' }]);
        });

        it('reads each load of a hydrate after every earlier load merged', async () => {
            const events : string[] = [];
            // the first load mounts the property the second correlates on.
            const external : Item = {
                load: { reference: 'id' },
                path: '',
                resolver: {
                    mount: (entities) => {
                        events.push('mount:external');

                        for (const entity of entities) {
                            entity.externalId = `x${entity.id}`;
                        }
                    },
                },
            };
            const remote : Item = {
                load: { reference: 'externalId' },
                path: '',
                resolver: {
                    mount: (entities, { rows, referenceOf }) => {
                        events.push('mount:remote');

                        for (const entity of entities) {
                            entity.remote = rows.filter((row) => row.parent === referenceOf(entity)).length;
                        }
                    },
                },
            };
            const set = new KeyLoadSet({ items: [external, remote], appended: [{ path: '', key: 'id' }] });
            const records : ObjectLiteral[] = [{ id: 1 }];

            await set.hydrate(records, async (planItem, ids) => {
                events.push(`read:${ids.join(',')}`);

                await Promise.resolve();

                return planItem === remote ? [{ parent: 'x1' }] : [];
            });

            expect(events).toEqual(['read:1', 'mount:external', 'read:x1', 'mount:remote']);
            expect(records).toEqual([{ externalId: 'x1', remote: 1 }]);
        });

        it('strips the appended keys when a read of a hydrate fails', async () => {
            const log : string[] = [];
            const set = new KeyLoadSet({
                items: [item('', 'id', log), item('', 'id', log)],
                appended: [{ path: '', key: 'id' }, { path: '', key: 'code' }],
            });
            const records : ObjectLiteral[] = [{
                id: 1, 
                code: 'a', 
                name: 'x', 
            }];
            const failure = new Error('remote down');
            let calls = 0;

            await expect(set.hydrate(records, async () => {
                calls++;

                if (calls === 1) {
                    return [];
                }

                throw failure;
            })).rejects.toBe(failure);

            expect(records).toEqual([{ name: 'x', rootRows: 0 }]);

            // a retry reads the references again and strips once it merged.
            await set.hydrate(records, async () => [{ parent: 1 }]);

            expect(records).toEqual([{ name: 'x', rootRows: 1 }]);
        });

        it('strips the appended keys when a reference of a hydrate is refused', async () => {
            const set = new KeyLoadSet({ items: [item('', 'realm', [])], appended: [{ path: '', key: 'realm' }] });
            const records : ObjectLiteral[] = [{ realm: { id: 1 }, name: 'x' }];

            await expect(set.hydrate(records, async () => [])).rejects.toMatchObject({ feature: 'key-load:reference' });

            expect(records).toEqual([{ name: 'x' }]);
        });

        it('strips the appended keys when a mount fails, and restores them for a retry', async () => {
            const seen : unknown[] = [];
            let fail = true;
            const flaky : Item = {
                load: { reference: 'id' },
                path: '',
                resolver: {
                    mount: (entities) => {
                        seen.push(entities.map((entity) => entity.code));

                        if (fail) {
                            throw new Error('mount failed');
                        }
                    },
                },
            };
            const set = new KeyLoadSet({ items: [flaky], appended: [{ path: '', key: 'id' }, { path: '', key: 'code' }] });
            const records : ObjectLiteral[] = [{
                id: 1, 
                code: 'a', 
                name: 'x', 
            }];

            expect(() => set.merge(records, flaky, [])).toThrow('mount failed');
            expect(records).toEqual([{ name: 'x' }]);

            fail = false;
            set.merge(records, flaky, []);

            // the retry read the column the failed merge stripped.
            expect(seen).toEqual([['a'], ['a']]);
            expect(records).toEqual([{ name: 'x' }]);
        });

        it('merges the rows a Promise answers, stripping the appended keys when it rejects', async () => {
            const log : string[] = [];
            const root = item('', 'id', log);
            const set = new KeyLoadSet({ items: [root], appended: [{ path: '', key: 'id' }] });
            const records : ObjectLiteral[] = [{ id: 1, name: 'x' }];
            const failure = new Error('statement failed');

            const rejected = set.merge(records, root, Promise.reject(failure));

            // the set merges one load at a time, a pending read included.
            expectFeature(() => set.merge(records, root, []), 'key-load:overlap');
            await expect(rejected).rejects.toBe(failure);
            expect(records).toEqual([{ name: 'x' }]);

            await set.merge(records, root, Promise.resolve([{ parent: 1 }]));

            expect(records).toEqual([{ name: 'x', rootRows: 1 }]);
            expect(log).toEqual(['']);
        });

        it('restores the appended keys for the mounts of a later round on the same records', async () => {
            const seen : unknown[] = [];
            const watch : Item = {
                load: {},
                path: '',
                resolver: {
                    mount: (entities) => {
                        seen.push(entities.map((entity) => entity.code));
                    },
                },
            };
            const set = new KeyLoadSet({ items: [watch], appended: [{ path: '', key: 'code' }] });
            const records : ObjectLiteral[] = [{ id: 1, code: 'a' }];

            await set.hydrate(records, async () => []);
            await set.hydrate(records, async () => []);

            expect(seen).toEqual([['a'], ['a']]);
            expect(records).toEqual([{ id: 1 }]);
        });
    });

    describe('a reference of several columns', () => {
        // a remote value per (realm, email): the mount finds a record's
        // value by the very reference object the read received.
        const directory = (fetched: unknown[][]) : Item => ({
            load: { reference: ['realm_id', 'email'] },
            path: 'user',
            resolver: {
                mount: (entities, { rows, referenceOf }) => {
                    const values = new Map(rows.map((row) => [row.reference, row.value]));

                    for (const entity of entities) {
                        entity.handle = values.get(referenceOf(entity)) ?? null;
                    }

                    fetched.push(entities.map((entity) => referenceOf(entity)));
                },
            },
        });

        it('reads one object per distinct combination, and answers each record the same object', async () => {
            const fetched : unknown[][] = [];
            const set = new KeyLoadSet({
                items: [directory(fetched)],
                appended: [{ path: 'user', key: 'realm_id' }, { path: 'user', key: 'email' }],
            });
            const records : ObjectLiteral[] = [
                { id: 1, user: { realm_id: 1, email: 'a' } },
                // equal by value: one reference.
                { id: 2, user: { realm_id: 1, email: 'a' } },
                { id: 3, user: { realm_id: 2, email: 'a' } },
                // a combination holding null references nothing.
                { id: 4, user: { realm_id: null, email: 'b' } },
            ];
            const read : unknown[][] = [];

            await set.hydrate(records, async (_item, references) => {
                read.push(references);

                return references.map((reference) => ({
                    reference,
                    value: `${String((reference as ObjectLiteral).email)}@${String((reference as ObjectLiteral).realm_id)}`,
                }));
            });

            expect(read).toEqual([[{ realm_id: 1, email: 'a' }, { realm_id: 2, email: 'a' }]]);
            expect(records.map((record) => record.user)).toEqual([
                { handle: 'a@1' },
                { handle: 'a@1' },
                { handle: 'a@2' },
                { handle: null },
            ]);
            // the instances the read received.
            expect(fetched[0]![0]).toBe(read[0]![0]);
            expect(fetched[0]![1]).toBe(read[0]![0]);
            expect(fetched[0]![3]).toBeUndefined();
        });

        it.each<[string, string | string[]]>([
            ['one column', 'realm_id'],
            ['two columns', ['realm_id', 'email']],
        ])('mounts each page by the references of its own read, read before either merge (%s)', (_name, reference) => {
            const item : Item = {
                load: { reference },
                path: '',
                resolver: {
                    mount: (entities, { rows, referenceOf }) => {
                        for (const entity of entities) {
                            entity.handle = rows.find((row) => row.reference === referenceOf(entity))?.value ?? null;
                        }
                    },
                },
            };
            const set = new KeyLoadSet({ items: [item], appended: [] });
            const fetch = (references: unknown[]) => references.map((reference) => ({ reference, value: JSON.stringify(reference) }));
            const first : ObjectLiteral[] = [{ realm_id: 1, email: 'a' }];
            const second : ObjectLiteral[] = [{ realm_id: 2, email: 'b' }];
            const firstReferences = set.referenceIds(first, item);
            const secondReferences = set.referenceIds(second, item);

            set.merge(first, item, fetch(firstReferences));
            set.merge(second, item, fetch(secondReferences));

            expect(first[0]!.handle).toEqual(JSON.stringify(firstReferences[0]));
            expect(second[0]!.handle).toEqual(JSON.stringify(secondReferences[0]));
        });

        it.each<[string, string | string[], boolean]>([
            ['one column, in read order', 'realm_id', false],
            ['one column, the later read first', 'realm_id', true],
            ['two columns, in read order', ['realm_id', 'email'], false],
            ['two columns, the later read first', ['realm_id', 'email'], true],
        ])('mounts a record two reads share by either read, merged in any order (%s)', (_name, reference, reversed) => {
            const item : Item = {
                load: { reference },
                path: '',
                resolver: {
                    mount: (entities, { rows, referenceOf }) => {
                        for (const entity of entities) {
                            entity.handle = rows.find((row) => row.reference === referenceOf(entity))?.value ?? null;
                        }
                    },
                },
            };
            const set = new KeyLoadSet({ items: [item], appended: [] });
            const shared : ObjectLiteral = { realm_id: 1, email: 'a' };
            // the later page holds the shared record and one equal to it by value.
            const pages : ObjectLiteral[][] = [[shared], [{ realm_id: 1, email: 'a' }, shared]];
            const reads = pages.map((page) => ({
                page,
                rows: set.referenceIds(page, item).map((reference) => ({ reference, value: 'x' })),
            }));

            for (const { page, rows } of reversed ? reads.reverse() : reads) {
                set.merge(page, item, rows);

                expect(page.map((record) => record.handle)).toEqual(page.map(() => 'x'));
            }
        });

        it('reads the references of the stripped columns for the documented loop', () => {
            const fetched : unknown[][] = [];
            const set = new KeyLoadSet({
                items: [directory(fetched)],
                appended: [{ path: 'user', key: 'realm_id' }, { path: 'user', key: 'email' }],
            });
            const [item] = set.items as [Item];
            const records : ObjectLiteral[] = [{ user: { realm_id: 1, email: 'a' } }];
            const references = set.referenceIds(records, item);

            set.merge(records, item, [{ reference: references[0], value: 'x' }]);

            expect(records).toEqual([{ user: { handle: 'x' } }]);
            // a repeated read finds the stripped columns, as one object again.
            expect(set.referenceIds(records, item)).toEqual([{ realm_id: 1, email: 'a' }]);
        });
    });

    describe('ReferenceIndex', () => {
        it('reads plain values for a reference listing its one column twice', () => {
            const index = new ReferenceIndex(['id', 'id']);

            expect(index.keys).toEqual(['id']);
            expect(index.collect([{ id: 1 }, { id: 2 }, { id: 1 }])).toEqual([1, 2]);
        });

        const read = (record: ObjectLiteral, key: string) => record[key];
        // the values of `a`, next to a fixed `b` for a reference of two columns.
        const collect = (values: unknown[], columns: 1 | 2) => {
            const index = new ReferenceIndex(columns === 1 ? 'a' : ['a', 'b'], read);
            const records = values.map((a) => ({ a, b: 'x' }));

            return {
                index,
                records,
                references: index.collect(records),
            };
        };

        it.each([1, 2] as const)('never merges values of different types (%s columns)', (columns) => {
            const values = [1, '1', 1n, true, 'true', new Date(0), new Date(0).toISOString(), new Uint8Array([171]), 'ab'];

            expect(collect(values, columns).references).toHaveLength(values.length);
        });

        it.each([1, 2] as const)('reads equal dates, binaries and bigints as one reference each, the first one met (%s columns)', (columns) => {
            const {
                index,
                records,
                references,
            } = collect([
                new Date(0),
                new Date(0),
                new Uint8Array([171]),
                new Uint8Array([171]),
                7n,
                7n,
            ], columns);

            expect(references).toHaveLength(3);
            expect(index.of(records[1]!)).toBe(index.of(records[0]!));
            expect(index.of(records[3]!)).toBe(index.of(records[2]!));
            expect(index.of(records[5]!)).toBe(index.of(records[4]!));
        });

        it('keeps combinations apart whose strings hold a separator', () => {
            const index = new ReferenceIndex(['a', 'b'], read);

            expect(index.collect([
                { a: 'x","y', b: 'z' },
                { a: 'x', b: 'y","z' },
                { a: 'x|y', b: 'z' },
                { a: 'x', b: 'y|z' },
            ])).toHaveLength(4);
        });

        it.each([1, 2] as const)('refuses a value that cannot be a reference (%s columns)', (columns) => {
            const circular : ObjectLiteral = { id: 1 };

            circular.self = circular;

            for (const value of [{ id: 1 }, [1], circular, { n: 1n }]) {
                expectFeature(() => collect([value], columns), 'key-load:reference');
            }
        });
    });

    describe('collectLoadKeys', () => {
        it('lists the reference columns, then the required ones, each once', () => {
            expect(collectLoadKeys({})).toEqual([]);
            expect(collectLoadKeys({
                reference: 'id',
                requires: ['email', 'id'],
            })).toEqual(['id', 'email']);
            expect(collectLoadKeys({
                reference: ['lat', 'lon'],
                requires: ['lon', 'name'],
            })).toEqual(['lat', 'lon', 'name']);
        });
    });

    describe('assertKeyLoad', () => {
        it('refuses a load reading rows without a reference to read them for', () => {
            expectFeature(() => assertKeyLoad({}, true, ''), 'key-load:reference');
            expect(() => assertKeyLoad({}, false, '')).not.toThrow();
            expect(() => assertKeyLoad({ reference: 'id' }, true, '')).not.toThrow();
            expect(() => assertKeyLoad({ reference: ['lat', 'lon'] }, true, '')).not.toThrow();
            // no column is no reference.
            expectFeature(() => assertKeyLoad({ reference: [] }, true, ''), 'key-load:reference');
        });

        it('refuses a dotted or escaped reference or required column unless the adapter selects it', () => {
            expectFeature(() => assertKeyLoad({ reference: 'realm.id' }, true, ''), 'key-load:reference');
            expectFeature(() => assertKeyLoad({ reference: ['realm_id', 'realm.id'] }, true, ''), 'key-load:reference');
            expectFeature(() => assertKeyLoad({ requires: ['email', 'profile.bio'] }, false, ''), 'key-load:requires');
            expect(() => assertKeyLoad({ requires: ['email'] }, false, 'user')).not.toThrow();
            // an escaped dot names the one property `a.b`, which a backend
            // selecting columns by name cannot select; memory reads it.
            expectFeature(() => assertKeyLoad({ reference: 'a\\.b' }, true, ''), 'key-load:reference');
            expectFeature(() => assertKeyLoad({ requires: ['a\\.b'] }, false, ''), 'key-load:requires');
            expect(() => assertKeyLoad({
                reference: 'a\\.b',
                requires: ['a\\.b'],
            }, true, '', () => true)).not.toThrow();

            // an adapter selecting and stripping the path (an embedded column).
            const embedded = (key: string) => key === 'identity.id';

            expect(() => assertKeyLoad({
                reference: 'identity.id',
                requires: ['identity.id'],
            }, true, '', embedded)).not.toThrow();
            expectFeature(() => assertKeyLoad({ reference: 'realm.id' }, true, '', embedded), 'key-load:reference');
            // no name is no property, whatever the adapter selects.
            expectFeature(() => assertKeyLoad({ requires: [''] }, false, 'user', () => true), 'key-load:requires');
        });
    });
});
