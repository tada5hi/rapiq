/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver, KeyLoadRequest } from '@rapiq/core';
import { KeyResolverRegistry, createKeySchemaLookup, mergeKeyResolvers } from '../../../src';
import { expectFeature } from '../key-value/utils';

type Context = { path: string };

function claim(name: string, requests: [string, KeyLoadRequest][] = []) : IKeyResolver<Context> {
    return {
        has: (key) => key.name === name,
        filter: () => undefined,
        planLoads: (request, context) => {
            requests.push([context.path, request]);

            return [{ name, path: context.path }];
        },
        mount: () => undefined,
    };
}

// an item's user, and the user's friend: two paths of one schema.
const schemas : Record<string, string> = {
    '': 'item', 
    user: 'user', 
    'user.friend': 'user', 
};
const options = {
    context: (path: string) => ({ path }),
    isRelationPath: (path: string) => path in schemas && path !== '',
    schemaOf: (path: string) => schemas[path],
};

describe('src/keys/resolver-registry', () => {
    it('reads a key at the schema of its records, in the context of their path', () => {
        const locale = claim('locale');
        const registry = new KeyResolverRegistry({ user: [locale] }, options);

        expect(registry.resolve('user.locale')).toEqual({
            path: 'user',
            name: 'locale',
            key: { schema: 'user', name: 'locale' },
            resolver: locale,
        });
        expect(registry.resolve('user.friend.locale')).toMatchObject({ path: 'user.friend', resolver: locale });
        // the item records have no resolver of `locale`.
        expect(registry.resolve('locale')).toEqual({ path: '', name: 'locale' });
        expect(registry.context('user')).toEqual({ path: 'user' });
    });

    it('asks every resolver to check itself against the resolvers of its schema', () => {
        const calls : unknown[][] = [];
        const checked : IKeyResolver<Context> = {
            ...claim('theme'),
            validate: (resolvers, context) => {
                calls.push([resolvers, context]);
            },
        };
        const user = [claim('locale'), checked];

        new KeyResolverRegistry({ user, item: [claim('title')] }, options).validate();

        expect(calls).toEqual([[user, { path: '' }]]);
    });

    it('refuses a resolver claiming a key its records store themselves, when the key is read', () => {
        const stored : unknown[] = [];
        const email = claim('email');
        const checked : IKeyResolver<Context> = { ...claim('id'), validate: () => undefined };
        const registry = new KeyResolverRegistry({ user: [email, checked], item: [claim('email')] }, {
            ...options,
            isStored: (key, resolver) => {
                stored.push([key, resolver]);

                return key.path === 'user' && key.name !== 'email';
            },
        });

        // constructing and validating the adapter reads no key.
        registry.validate();
        expect(stored).toEqual([]);

        // a resolver with its own check is looked up as well.
        expectFeature(() => registry.resolve('user.id'), 'key-resolver:overlap');
        expect(registry.resolve('user.email')).toMatchObject({ resolver: email });
        expect(stored).toEqual([[{ path: 'user', name: 'id' }, checked], [{ path: 'user', name: 'email' }, email]]);
    });

    it('refuses a prefix named like a column or a relation its records store', () => {
        // the prefix would take over the keys of that relation (`realm.name`
        // read as the key `name` below a prefix `realm`).
        const realm : IKeyResolver<Context> = { ...claim('realm'), has: (key) => key.name.startsWith('realm.') };
        const registry = new KeyResolverRegistry({ item: [realm] }, {
            ...options,
            isStored: (key) => key.path === '' && key.name === 'realm',
        });

        expectFeature(() => registry.resolve('realm.name'), 'key-resolver:overlap');
    });

    it('adds the resolvers of a read after its own, checks them together, and reads the read\'s schemas', () => {
        const calls : unknown[] = [];
        const own : IKeyResolver<Context> = {
            ...claim('locale'),
            validate: (resolvers) => {
                calls.push(resolvers);
            },
        };
        const added = claim('theme');
        const registry = new KeyResolverRegistry({ user: [own] }, { ...options, schemaOf: undefined });
        const read = registry.forRead({ resolvers: { user: [added] }, schemaOf: options.schemaOf });

        expect(read.resolvers).toEqual({ user: [own, added] });
        expect(calls).toEqual([[own, added]]);
        expect(read.resolve('user.theme')).toMatchObject({ resolver: added });
        // the adapter's registry stays as it was.
        expect(registry.resolvers).toEqual({ user: [own] });
        expect(registry.schemaOf('user')).toBeUndefined();
        // a read adding nothing checks nothing again.
        registry.forRead({ schemaOf: options.schemaOf });
        expect(calls).toHaveLength(1);
    });

    it('plans the loads at every path the schema of a resolver appears at, the root first', () => {
        const requests : [string, KeyLoadRequest][] = [];
        const locale = claim('locale', requests);
        const title = claim('title', requests);
        const registry = new KeyResolverRegistry({ user: [locale], item: [title] }, options);
        const claimed = { schema: 'user', name: 'locale' };
        const accepted : unknown[] = [];

        const items = registry.planLoads(
            [{
                resolver: locale, 
                key: claimed, 
                path: 'user.friend', 
            }],
            ['user', ''],
            (load, path) => {
                accepted.push([load, path]);
            },
        );

        expect(items).toEqual([
            {
                resolver: locale, 
                load: { name: 'locale', path: 'user' }, 
                path: 'user', 
            },
            {
                resolver: locale, 
                load: { name: 'locale', path: 'user.friend' }, 
                path: 'user.friend', 
            },
            {
                resolver: title, 
                load: { name: 'title', path: '' }, 
                path: '', 
            },
        ]);
        expect(requests).toEqual([
            ['user', { keys: [], whole: true }],
            ['user.friend', { keys: [claimed], whole: false }],
            ['', { keys: [], whole: true }],
        ]);
        expect(accepted).toHaveLength(3);
    });

    it('merges maps per schema, the later lists last', () => {
        const a = claim('a');
        const b = claim('b');

        expect(mergeKeyResolvers({ user: [a] }, undefined, { user: [b], realm: [] })).toEqual({ user: [a, b] });
        expect(mergeKeyResolvers(undefined, { user: [] })).toBeUndefined();
    });

    it('reads the schemas of a query built by hand from the adapter\'s source, none without it', () => {
        const schemaOf = createKeySchemaLookup(undefined, { schema: 'item' });

        expect(schemaOf!('')).toEqual('item');
        expect(createKeySchemaLookup(undefined)).toBeUndefined();
    });
});
