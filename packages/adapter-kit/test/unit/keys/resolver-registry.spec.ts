/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    GenericKeyResolver,
    IKeyResolver,
    KeyLoadRequest,
    KeyMount,
} from '@rapiq/core';
import {
    SchemaRegistry,
    defineComputedKey,
    defineSchema,
    flatKeyMount,
    prefixKeyMount,
} from '@rapiq/core';
import { KeyResolverRegistry } from '../../../src';
import { mergeKeyResolvers } from '../../../src/keys/resolver-registry';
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

    describe('forRead', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'item' }));
        registry.add(defineSchema({ name: 'user', schemaMapping: { friend: 'user' } }));

        const { schemaOf: _schemaOf, ...base } = options;

        it('adds the resolvers of a read after its own and checks them together', () => {
            const calls : unknown[] = [];
            const own : IKeyResolver<Context> = {
                ...claim('locale'),
                validate: (resolvers) => {
                    calls.push(resolvers);
                },
            };
            const added = claim('theme');
            const adapter = new KeyResolverRegistry({ user: [own] }, base);
            const read = adapter.forRead({
                resolvers: { user: [added] },
                schema: 'item',
                registry,
            })!;

            expect(read.resolvers).toEqual({ user: [own, added] });
            expect(calls).toEqual([[own, added]]);
            expect(read.resolve('user.theme')).toMatchObject({ resolver: added });
            expect(read.resolve('user.friend.locale')).toMatchObject({ path: 'user.friend', resolver: own });
            // the adapter's registry stays as it was.
            expect(adapter.resolvers).toEqual({ user: [own] });
            // a read adding nothing checks nothing again.
            adapter.forRead({ schema: 'item', registry });
            expect(calls).toHaveLength(1);
        });

        it('adds a list the adapter registered already once', () => {
            const locale = claim('locale');
            const map = { user: [locale] };
            const read = new KeyResolverRegistry(map, base).forRead({ resolvers: map, schema: 'user' })!;

            expect(read.resolvers).toEqual({ user: [locale] });
            expect(read.resolve('locale')).toMatchObject({ resolver: locale });
        });

        it('reads the schema given as a schema object as one given by its name', () => {
            const read = new KeyResolverRegistry({ user: [claim('locale')] }, base).forRead({ schema: registry.get('item')!, registry })!;

            expect(read.resolve('user.locale')).toMatchObject({ path: 'user', key: { schema: 'user', name: 'locale' } });
            expect(read.resolve('locale')).toEqual({ path: '', name: 'locale' });
        });

        it('reads a schema object nobody registered, its relations through the registry', () => {
            const order = defineSchema({ name: 'order', schemaMapping: { buyer: 'user' } });
            const adapter = new KeyResolverRegistry({ order: [claim('number')], user: [claim('locale')] }, {
                ...base,
                isRelationPath: (path: string) => path === 'buyer',
            });
            const read = adapter.forRead({
                schema: order,
                registry,
            })!;

            expect(read.resolve('number')).toMatchObject({ key: { schema: 'order', name: 'number' } });
            expect(read.resolve('buyer.locale')).toMatchObject({ path: 'buyer', key: { schema: 'user', name: 'locale' } });

            // without a registry only the root has a schema.
            const alone = adapter.forRead({ schema: order })!;

            expect(alone.resolve('buyer.locale')).toEqual({ path: 'buyer', name: 'locale' });
        });

        it('serves no key on a read without resolvers, an empty list being none', () => {
            expect(new KeyResolverRegistry({}, base).forRead({})).toBeUndefined();
            expect(new KeyResolverRegistry({ user: [] }, base).forRead({ resolvers: { item: [] } })).toBeUndefined();
        });

        it('refuses a read with resolvers but no schema information as a whole, whatever it names', () => {
            const adapter = new KeyResolverRegistry({ user: [claim('locale')] }, base);
            // a server configuration fault: no issue trace.
            const refusal = expect.objectContaining({ feature: 'key-resolver:schema', issues: [] });

            expect(() => adapter.forRead({})).toThrow(refusal);
            expect(() => adapter.forRead({ registry })).toThrow(refusal);
            expect(() => new KeyResolverRegistry({}, base).forRead({ resolvers: { user: [claim('locale')] } })).toThrow(refusal);
        });

        it('reads a key of records without a schema as a column', () => {
            const read = new KeyResolverRegistry({ user: [claim('locale')] }, base).forRead({ schema: 'item' })!;

            // no registry: the relation `user` has no schema.
            expect(read.resolve('user.locale')).toEqual({ path: 'user', name: 'locale' });
        });

        it('serves no key below a relation without a schema, nor below an unknown root', () => {
            const local = new SchemaRegistry();

            local.add(defineSchema({ name: 'item' }));
            local.add(defineSchema({ name: 'realm' }));

            const adapter = new KeyResolverRegistry({ realm: [claim('locale')] }, { ...base, isRelationPath: () => true });

            // `owner` maps to no schema: `realm` below it is no realm.
            expect(adapter.forRead({ schema: 'item', registry: local })!.resolve('owner.realm.locale'))
                .toEqual({ path: 'owner.realm', name: 'locale' });
            // an unregistered root: its relations resolve to no schema either.
            expect(adapter.forRead({ schema: 'order', registry: local })!.resolve('realm.locale'))
                .toEqual({ path: 'realm', name: 'locale' });
        });

        it('continues a read with its schema when the next one carries none', () => {
            const locale = claim('locale');
            const theme = claim('theme');
            const first = new KeyResolverRegistry({}, base).forRead({ resolvers: { user: [locale] }, schema: 'user' })!;
            const next = first.forRead({ resolvers: { user: [theme] } })!;

            expect(next.resolvers).toEqual({ user: [locale, theme] });
            expect(next.resolve('locale')).toMatchObject({ resolver: locale });
        });

        it('continues a read with the schema of the read it continues, never the adapter\'s', () => {
            const locale = claim('locale');
            const adapter = new KeyResolverRegistry({}, base);
            const first = adapter.forRead({
                resolvers: { user: [locale] }, 
                schema: 'user', 
                registry, 
            })!;

            expect(first.forRead({ schema: 'item', registry })!.resolve('locale'))
                .toMatchObject({ key: { schema: 'user', name: 'locale' }, resolver: locale });

            // a read without resolvers is continued alike.
            const plain = adapter.bindRead({ schema: 'user', registry });

            expect(plain.isEmpty()).toBe(true);
            expect(plain.forRead({
                resolvers: { user: [locale] }, 
                schema: 'item', 
                registry, 
            })!.resolve('locale'))
                .toMatchObject({ key: { schema: 'user', name: 'locale' }, resolver: locale });
        });
    });

    describe('resolvers declared on a schema', () => {
        const declaredOn = (keyResolvers: GenericKeyResolver[]) => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({ name: 'item' }));
            registry.add(defineSchema({
                name: 'user',
                schemaMapping: { friend: 'user' },
                keyResolvers,
            }));

            return registry;
        };
        const { schemaOf: _schemaOf, ...base } = options;

        it('serves the schema\'s, then the adapter\'s, then the read\'s at every path of its records, each once', () => {
            const locale = defineComputedKey({ name: 'locale', compute: () => 'de' });
            const theme = defineComputedKey({ name: 'theme', compute: () => 'dark' });
            const nickname = claim('nickname');
            const title = claim('title');
            const registry = declaredOn([locale, theme]);
            const bound = new KeyResolverRegistry({ user: [theme, nickname] }, base).bindRead({
                resolvers: { user: [nickname, title] },
                schema: 'item',
                registry,
            });

            expect(bound.resolversAt('user')).toEqual([locale, theme, nickname, title]);
            expect(bound.resolversAt('user.friend')).toEqual([locale, theme, nickname, title]);
            expect(bound.resolve('user.friend.locale')).toMatchObject({ path: 'user.friend', resolver: locale });
            // the item records declare none.
            expect(bound.resolversAt('')).toEqual([]);
            expect(bound.isEmpty()).toBe(false);
        });

        it('checks the resolvers a schema declares with the adapter\'s of that schema', () => {
            const locale = defineComputedKey({ name: 'locale', compute: () => 'de' });
            const stored : IKeyResolver<Context> = { ...claim('locale'), keyMount: flatKeyMount(['locale']) };
            const bound = new KeyResolverRegistry({ user: [stored] }, base).bindRead({
                schema: 'item',
                registry: declaredOn([locale]),
            });

            expectFeature(() => bound.resolve('user.locale'), 'key-resolver:overlap');
        });

        it('finds none without schema information: every key a column', () => {
            const registry = new KeyResolverRegistry({}, base);

            expect(registry.forRead({})).toBeUndefined();
            expect(registry.forRead({
                schema: 'user',
                registry: declaredOn([defineComputedKey({ name: 'locale', compute: () => 'de' })]),
            }))
                .toBeDefined();
        });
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

    it('merges maps per schema, the later lists last, each resolver once', () => {
        const a = claim('a');
        const b = claim('b');

        expect(mergeKeyResolvers({ user: [a] }, undefined, { user: [b, a], realm: [] })).toEqual({ user: [a, b] });
        expect(mergeKeyResolvers(undefined, { user: [] })).toBeUndefined();
    });

    it('refuses a whole read mounting a name its records store, before any load is planned', () => {
        const mountOf = (mount: KeyMount) : IKeyResolver<Context> => ({ ...claim('locale'), keyMount: mount });
        const flat = mountOf(flatKeyMount(['email', 'theme']));
        const prefix = mountOf(prefixKeyMount('profile'));
        const isStored = (key: { path: string, name: string }) => key.path === 'user' && ['email', 'profile'].includes(key.name);
        const plan = (resolver: IKeyResolver<Context>) => new KeyResolverRegistry({ user: [resolver] }, { ...options, isStored })
            .planLoads([], ['user']);

        expectFeature(() => plan(flat), 'key-resolver:overlap');
        expectFeature(() => plan(prefix), 'key-resolver:overlap');
        // a resolver serving no name its records store loads.
        expect(plan(mountOf(flatKeyMount(['theme'])))).toHaveLength(1);
    });
});
