/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver } from '@rapiq/core';
import { KeyResolverRegistry, collectStoredKeys } from '../../../src';
import { expectFeature } from '../key-value/utils';

type Context = { paths: string[] };

function claim(name: string) : IKeyResolver<Context> {
    return {
        has: (key, context) => key.name === name && context.paths.includes(key.scope),
        filter: () => undefined,
        planLoads: () => undefined,
        mount: () => undefined,
    };
}

describe('src/keys/resolver-registry', () => {
    const locale = claim('locale');
    const keyResolverRegistry = new KeyResolverRegistry([locale], {
        context: () => ({ paths: ['', 'user'] }),
        isRelationPath: (path) => path === 'user',
    });

    it('reads a key by the relation paths of the root, in its context', () => {
        expect(keyResolverRegistry.resolve('user.locale')).toEqual({ key: { scope: 'user', name: 'locale' }, resolver: locale });
        expect(keyResolverRegistry.resolve('user.locale', { paths: [''] })).toEqual({ key: { scope: 'user', name: 'locale' }, resolver: undefined });
        expect(keyResolverRegistry.resolve('name')).toEqual({ key: { scope: '', name: 'name' }, resolver: undefined });
    });

    it('asks every resolver to check itself against the list, in the adapter context', () => {
        const calls : unknown[][] = [];
        const checked : IKeyResolver<Context> = {
            ...claim('theme'),
            validate: (resolvers, context) => {
                calls.push([resolvers, context]);
            },
        };
        const resolvers = [locale, checked];

        new KeyResolverRegistry(resolvers, { context: () => ({ paths: [''] }), isRelationPath: () => false }).validate();

        expect(calls).toEqual([[resolvers, { paths: [''] }]]);
    });

    it('refuses a resolver claiming a key the records store themselves, after the resolvers checked themselves', () => {
        const calls : string[] = [];
        const checked : IKeyResolver<Context> = {
            ...claim('id'),
            validate: () => {
                calls.push('validate');
            },
        };
        const registry = new KeyResolverRegistry([locale, checked, claim('email')], {
            context: () => ({ paths: ['', 'user'] }),
            isRelationPath: (path) => path === 'user',
            storedKeys: () => {
                calls.push('storedKeys');

                return [{ scope: '', name: 'id' }, { scope: 'user', name: 'email' }];
            },
        });

        expectFeature(() => registry.validate(), 'key-resolver:overlap');
        // a resolver with its own check (claiming `id`) is left to it.
        expect(calls).toEqual(['validate', 'storedKeys']);

        new KeyResolverRegistry([checked], {
            context: () => ({ paths: ['', 'user'] }),
            isRelationPath: (path) => path === 'user',
            storedKeys: () => [{ scope: '', name: 'id' }],
        }).validate();

        new KeyResolverRegistry([locale], {
            context: () => ({ paths: ['', 'user'] }),
            isRelationPath: (path) => path === 'user',
            storedKeys: () => [{ scope: 'user', name: 'email' }],
        }).validate();
    });

    it('collects the stored keys of every owner a query reaches, each at the first relation path reaching it', () => {
        const owners : Record<string, { fields: string[], relations: Record<string, string> }> = {
            item: { fields: ['id', 'user'], relations: { user: 'user' } },
            user: { fields: ['id', 'email', 'items', 'realm'], relations: { items: 'item', realm: 'realm' } },
            realm: { fields: ['id', 'users'], relations: { users: 'user' } },
        };
        const ownerAt = (scope: string) => {
            let owner = 'item';

            for (const segment of scope.length > 0 ? scope.split('.') : []) {
                owner = owners[owner]!.relations[segment]!;
            }

            return owner;
        };

        expect(collectStoredKeys({
            ownerOf: ownerAt,
            fieldsOf: (owner) => owners[owner]!.fields,
            isRelation: (owner, field) => Object.hasOwn(owners[owner]!.relations, field),
        })).toEqual([
            { scope: '', name: 'id' },
            { scope: '', name: 'user' },
            { scope: 'user', name: 'id' },
            { scope: 'user', name: 'email' },
            { scope: 'user', name: 'items' },
            { scope: 'user', name: 'realm' },
            { scope: 'user.realm', name: 'id' },
            { scope: 'user.realm', name: 'users' },
        ]);
    });
});
