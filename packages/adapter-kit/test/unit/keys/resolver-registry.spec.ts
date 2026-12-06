/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver } from '@rapiq/core';
import { KeyResolverRegistry } from '../../../src';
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

    it('refuses a resolver without its own check claiming a key the records store themselves, when the key is read', () => {
        const stored : unknown[] = [];
        const checked : IKeyResolver<Context> = {
            ...claim('id'),
            validate: () => undefined,
        };
        const email = claim('email');
        const registry = new KeyResolverRegistry([locale, checked, email], {
            context: () => ({ paths: ['', 'user'] }),
            isRelationPath: (path) => path === 'user',
            isStored: (key) => {
                stored.push(key);

                return (key.scope === '' && key.name === 'id') ||
                    (key.scope === 'user' && key.name === 'email');
            },
        });

        // constructing and validating the adapter reads no key.
        registry.validate();
        expect(stored).toEqual([]);

        expectFeature(() => registry.resolve('user.email'), 'key-resolver:overlap');
        // a key no resolver claims, or one claimed but not stored, is no overlap.
        expect(registry.resolve('email')).toEqual({ key: { scope: '', name: 'email' }, resolver: email });
        expect(registry.resolve('user.locale')).toEqual({ key: { scope: 'user', name: 'locale' }, resolver: locale });
        expect(registry.resolve('name')).toEqual({ key: { scope: '', name: 'name' }, resolver: undefined });
        // a resolver with its own check (claiming `id`) is left to it.
        expect(registry.resolve('id')).toEqual({ key: { scope: '', name: 'id' }, resolver: checked });
        // only a claimed key without its resolver's check is looked up.
        expect(stored).toEqual([{ scope: 'user', name: 'email' }, { scope: '', name: 'email' }, { scope: 'user', name: 'locale' }]);
    });
});
