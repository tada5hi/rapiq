/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    ErrorCode,
    KeyValueSourceRegistry,
    collectScopeRecords,
    flatKeyValueMount,
    nestedKeyValueMount,
} from '../../../../src';
import type { KeyValueMount, KeyValueSource } from '../../../../src';

type Source = KeyValueSource & { paths?: string[], owner?: string };

function build(mount: KeyValueMount, extra: { paths?: string[], owner?: string } = {}): Source {
    return {
        ...extra,
        mount,
        decode: (row) => row.value,
        encode: (operand) => ({ value: String(operand) }),
    };
}

function expectOverlap(fn: () => unknown) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as AdapterError).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
    expect((error as { feature?: string }).feature).toEqual('key-value:overlap');
}

/**
 * Sources owned by the relation paths they list (`''` = the root).
 */
function byPaths(items: Source[]) : KeyValueSourceRegistry<Source> {
    return new KeyValueSourceRegistry(items, { ownersOf: (item) => item.paths ?? [''] });
}

describe('src/key-value/registry (scopes)', () => {
    describe('resolve', () => {
        it('resolves a name of a relation scope its source lists as a path', () => {
            const user = build(flatKeyValueMount(['locale']), { paths: ['user'] });
            const registry = byPaths([user]);

            expect(registry.resolve('user.locale')).toEqual({
                source: user,
                scope: 'user',
                key: 'locale',
                name: 'locale',
            });
            expect(registry.resolve('locale')).toBeUndefined();
            expect(registry.resolve('role.locale')).toBeUndefined();
            expect(registry.resolve('user.other')).toBeUndefined();
        });

        it('resolves at depth two', () => {
            const user = build(flatKeyValueMount(['locale']), { paths: ['session.user'] });
            const registry = byPaths([user]);

            expect(registry.resolve('session.user.locale')).toEqual({
                source: user,
                scope: 'session.user',
                key: 'locale',
                name: 'locale',
            });
            expect(registry.resolve('user.locale')).toBeUndefined();
        });

        it('serves every scope addressing the owner, and the root only when it is the owner', () => {
            const user = build(flatKeyValueMount(['locale']), { owner: 'User' });
            const owners : Record<string, string> = {
                '': 'UserRole',
                user: 'User',
                'role.users': 'User',
                role: 'Role',
            };
            const registry = new KeyValueSourceRegistry([user], {
                ownersOf: (item) => [item.owner],
                ownerAt: (scope) => owners[scope],
            });

            expect(registry.resolve('user.locale')).toEqual({
                source: user,
                scope: 'user',
                key: 'locale',
                name: 'locale',
            });
            expect(registry.resolve('role.users.locale')?.scope).toEqual('role.users');
            expect(registry.resolve('locale')).toBeUndefined();
            expect(registry.resolve('role.locale')).toBeUndefined();
            // a scope without an owner serves nothing.
            expect(registry.resolve('unknown.locale')).toBeUndefined();
        });

        it('keeps a nested mount root-only', () => {
            const attributes = build(nestedKeyValueMount('attributes'), { owner: 'User' });
            const registry = new KeyValueSourceRegistry([attributes], {
                ownersOf: (item) => [item.owner],
                ownerAt: (scope) => (scope === '' ? 'Role' : 'User'),
            });

            expect(registry.resolve('attributes.a')).toBeUndefined();
            expect(registry.resolve('user.attributes.a')).toBeUndefined();
            expect(registry.isRelation('attributes')).toBe(false);
            expect(registry.isRelationKey('attributes.a')).toBe(false);
        });
    });

    describe('overlap', () => {
        it('refuses two sources of one owner serving one name', () => {
            expectOverlap(() => byPaths([
                build(flatKeyValueMount(['locale']), { paths: ['user'] }),
                build(flatKeyValueMount(['locale']), { paths: ['user'] }),
            ]));
        });

        it('refuses an overlap at one of several owners', () => {
            expectOverlap(() => byPaths([
                build(flatKeyValueMount(['locale']), { paths: ['', 'user'] }),
                build(flatKeyValueMount(['locale']), { paths: ['session.user', 'user'] }),
            ]));
        });

        it('owns the root only by default', () => {
            const registry = new KeyValueSourceRegistry([build(flatKeyValueMount(['locale']), { paths: ['user'] })]);

            expect(registry.resolve('locale')).toBeDefined();
            expect(registry.resolve('user.locale')).toBeUndefined();
        });

        it('accepts one name served by sources of different owners', () => {
            const root = build(flatKeyValueMount(['locale']));
            const user = build(flatKeyValueMount(['locale']), { paths: ['user'] });
            const registry = byPaths([root, user]);

            expect(registry.resolve('locale')?.source).toBe(root);
            expect(registry.resolve('user.locale')?.source).toBe(user);
        });

        it('asserts no overlap against the keys of a given owner', () => {
            const registry = new KeyValueSourceRegistry([
                build(flatKeyValueMount(['locale']), { owner: 'User' }),
            ], {
                ownersOf: (item) => [item.owner],
                ownerAt: (scope) => (scope === '' ? 'UserRole' : 'User'),
            });

            expect(() => registry.assertNoOverlap(['id', 'locale'])).not.toThrow();
            expectOverlap(() => registry.assertNoOverlap(['id', 'locale'], 'User'));
        });
    });

    describe('select', () => {
        const user = build(flatKeyValueMount(['locale', 'colorMode']), { paths: ['user'] });
        const registry = byPaths([user]);

        it('loads every name of an included scope without fields', () => {
            expect(registry.select([], { scopes: ['user'] })).toEqual([
                {
                    source: user,
                    scope: 'user',
                    names: ['locale', 'colorMode'],
                },
            ]);
        });

        it('loads only the named of a narrowed scope', () => {
            expect(registry.select([{ name: 'user.locale' }], { scopes: ['user'] })).toEqual([
                {
                    source: user,
                    scope: 'user',
                    names: ['locale'],
                },
            ]);
        });

        it('subtracts the excluded of a scope', () => {
            expect(registry.select([{ name: 'user.locale', operator: '-' }], { scopes: ['user'] })).toEqual([
                {
                    source: user,
                    scope: 'user',
                    names: ['colorMode'],
                },
            ]);
        });

        it('loads nothing for a scope not listed (joined for a filter only)', () => {
            expect(registry.select([])).toEqual([]);
            expect(registry.select([], { scopes: ['role'] })).toEqual([]);
        });

        it('serves every path one source lists', () => {
            const source = build(flatKeyValueMount(['locale']), { paths: ['', 'user', 'session.user'] });
            const scoped = byPaths([source]);

            expect(scoped.resolve('locale')?.scope).toEqual('');
            expect(scoped.resolve('user.locale')?.scope).toEqual('user');
            expect(scoped.resolve('session.user.locale')?.scope).toEqual('session.user');
            expect(scoped.resolve('role.locale')).toBeUndefined();
            expect(scoped.select([{ name: 'user.locale' }], { scopes: ['user', 'session.user'] })).toEqual([
                {
                    source,
                    scope: '',
                    names: ['locale'],
                },
                {
                    source,
                    scope: 'user',
                    names: ['locale'],
                },
                {
                    source,
                    scope: 'session.user',
                    names: ['locale'],
                },
            ]);
        });

        it('selects per scope for one owner at two paths', () => {
            const source = build(flatKeyValueMount(['locale']), { owner: 'User' });
            const owners : Record<string, string> = {
                '': 'UserRole', 
                user: 'User', 
                'role.users': 'User', 
            };
            const scoped = new KeyValueSourceRegistry([source], {
                ownersOf: (item) => [item.owner],
                ownerAt: (scope) => owners[scope],
            });

            expect(scoped.select([], { scopes: ['user', 'role.users'] })).toEqual([
                {
                    source,
                    scope: 'user',
                    names: ['locale'],
                },
                {
                    source,
                    scope: 'role.users',
                    names: ['locale'],
                },
            ]);
        });
    });

    describe('collectScopeRecords', () => {
        it('answers the root records for the root scope', () => {
            const records = [{ id: 1 }, { id: 2 }];

            expect(collectScopeRecords(records, '')).toEqual(records);
        });

        it('walks a to-one relation and skips a missing one', () => {
            const a = { id: 7 };
            const records = [{ id: 1, user: a }, { id: 2, user: null }, { id: 3 }];

            const output = collectScopeRecords(records, 'user');

            expect(output).toHaveLength(1);
            expect(output[0]).toBe(a);
        });

        it('walks every element of a to-many relation', () => {
            const a = { id: 7 };
            const b = { id: 8 };
            const records = [{ id: 1, users: [a, null, b] }, { id: 2, users: [] }];

            expect(collectScopeRecords(records, 'users')).toEqual([a, b]);
        });

        it('walks at depth two and collects a shared entity once', () => {
            const a = { id: 7 };
            const b = { id: 8 };
            const role = { id: 3, users: [a, b] };
            const records = [
                { id: 1, role },
                { id: 2, role },
                { id: 4, role: null },
            ];

            const output = collectScopeRecords(records, 'role.users');

            expect(output).toHaveLength(2);
            expect(output[0]).toBe(a);
            expect(output[1]).toBe(b);
        });
    });
});
