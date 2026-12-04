/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver } from '@rapiq/core';
import { KeyResolverSet } from '../../../src';

type Context = { paths: string[] };

function claim(name: string) : IKeyResolver<Context> {
    return {
        has: (key, context) => key.name === name && context.paths.includes(key.scope),
        filter: () => undefined,
        load: () => undefined,
        mount: () => undefined,
    };
}

describe('src/keys/resolver-set', () => {
    const locale = claim('locale');
    const set = new KeyResolverSet([locale], {
        context: () => ({ paths: ['', 'user'] }),
        isRelationPath: (path) => path === 'user',
    });

    it('reads a key by the relation paths of the root, in its context', () => {
        expect(set.resolve('user.locale')).toEqual({ key: { scope: 'user', name: 'locale' }, resolver: locale });
        expect(set.resolve('user.locale', { paths: [''] })).toEqual({ key: { scope: 'user', name: 'locale' }, resolver: undefined });
        expect(set.resolve('name')).toEqual({ key: { scope: '', name: 'name' }, resolver: undefined });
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

        new KeyResolverSet(resolvers, { context: () => ({ paths: [''] }), isRelationPath: () => false }).validate();

        expect(calls).toEqual([[resolvers, { paths: [''] }]]);
    });
});
