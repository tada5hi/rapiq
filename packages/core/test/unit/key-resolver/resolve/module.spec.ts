/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    Aggregate,
    Aggregates,
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    Group,
    Groups,
    ITSELF,
    Query,
    Relation,
    Relations,
    SchemaRegistry,
    Sort,
    Sorts,
    assertKeyUsage,
    createQuerySchemaNameLookup,
    defineComputedKey,
    defineKeyResolvers,
    defineRemoteKey,
    defineSchema,
    eq,
    mergeQueries,
    resolveKey,
} from '../../../../src';
import { stampQuerySchema } from '../../../../src/key-resolver/schema';
import { toKeyReadings } from '../../../../src/key-resolver/resolve';
import type { IKeyResolver, SchemaKey } from '../../../../src';

/**
 * The context a resolver is asked in: the relation path of the key's
 * records, and every key it was asked about.
 */
type Context = { path: string, calls: { path: string, key: SchemaKey }[] };

/**
 * A resolver claiming `names` of the schema it is registered under.
 */
function claim(names: string[]) : IKeyResolver<Context> {
    return {
        has: (key, context) => {
            context.calls.push({ path: context.path, key });

            return names.includes(key.name);
        },
        filter: () => undefined,
        planLoads: () => undefined,
        mount: () => undefined,
    };
}

// an item's user and the user's realm: three schemas.
const schemas : Record<string, string> = {
    '': 'item',
    user: 'user',
    'user.realm': 'realm',
};
const schemaOf = (path: string) => schemas[path];

function expectFeature(fn: () => unknown, feature: string) : AdapterError {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as AdapterError).feature).toEqual(feature);

    return error as AdapterError;
}

/**
 * A refusal of a key the request named: it carries an issue trace, so
 * it is answered like a parse failure (400) rather than a server error.
 */
function expectTraced(fn: () => unknown, feature: string, path: string[]) {
    const error = expectFeature(fn, feature);

    expect(error.code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
    expect(error.issues).toEqual([expect.objectContaining({
        code: ErrorCode.FEATURE_UNSUPPORTED,
        path,
        meta: { parameter: feature.substring(0, feature.indexOf(':')) },
        message: error.message,
    })]);
}

const relations = ['user', 'user.realm'];
const isRelationPath = (path: string) => relations.includes(path);

/**
 * Resolve through `resolvers` with the schemas above.
 */
function resolveWith(resolvers: Record<string, IKeyResolver<Context>[]>, calls: Context['calls'] = []) {
    return (name: string) => resolveKey(name, {
        resolvers,
        context: (path) => ({ path, calls }),
        schemaOf,
        isRelationPath,
    });
}

describe('src/key-resolver/resolve', () => {
    describe('toKeyReadings', () => {
        it('reads an undotted key at the root', () => {
            expect(toKeyReadings('locale', { isRelationPath })).toEqual([{ path: '', name: 'locale' }]);
        });

        it('reads a dotted key at the root without a relation path', () => {
            expect(toKeyReadings('attributes.app.theme')).toEqual([
                { path: '', name: 'attributes.app.theme' },
            ]);
            expect(toKeyReadings('attributes.app.theme', { isRelationPath })).toEqual([
                { path: '', name: 'attributes.app.theme' },
            ]);
        });

        it('reads the longest relation path first', () => {
            expect(toKeyReadings('user.realm.attributes.app', { isRelationPath })).toEqual([
                { path: 'user.realm', name: 'attributes.app' },
                { path: 'user', name: 'realm.attributes.app' },
                { path: '', name: 'user.realm.attributes.app' },
            ]);
        });

        it('stops at the first head that is no relation path', () => {
            // `realm` alone is no relation path of the root.
            expect(toKeyReadings('realm.user.name', { isRelationPath })).toEqual([
                { path: '', name: 'realm.user.name' },
            ]);
        });

        it('never splits at an empty segment', () => {
            expect(toKeyReadings('user.', { isRelationPath: () => true })).toEqual([{ path: '', name: 'user.' }]);
            expect(toKeyReadings('.user', { isRelationPath: () => true })).toEqual([{ path: '', name: '.user' }]);
        });
    });

    describe('resolveKey', () => {
        it('asks the resolvers of the schema of the key\'s records, in the context of their path', () => {
            const resolver = claim(['locale']);
            const calls : Context['calls'] = [];

            expect(resolveWith({ user: [resolver] }, calls)('user.locale')).toEqual({
                path: 'user',
                name: 'locale',
                key: { schema: 'user', name: 'locale' },
                resolver,
            });
            expect(calls).toEqual([{ path: 'user', key: { schema: 'user', name: 'locale' } }]);
        });

        it('serves one key of a schema at every relation path its records sit at', () => {
            const resolver = claim(['locale']);
            const resolve = (name: string) => resolveKey(name, {
                resolvers: { user: [resolver] },
                context: (path) => ({ path, calls: [] }),
                // a user and the user's friend.
                schemaOf: (path) => (path === '' || path === 'friend' ? 'user' : undefined),
                isRelationPath: (path) => path === 'friend',
            });

            expect(resolve('locale')).toMatchObject({
                path: '',
                key: { schema: 'user', name: 'locale' },
                resolver,
            });
            expect(resolve('friend.locale')).toMatchObject({
                path: 'friend',
                key: { schema: 'user', name: 'locale' },
                resolver,
            });
        });

        it('reads a dotted wildcard key at the root, never at its last dot', () => {
            const resolver = claim(['attributes.app.theme']);

            expect(resolveWith({ item: [resolver] })('attributes.app.theme')).toMatchObject({
                path: '',
                key: { schema: 'item', name: 'attributes.app.theme' },
                resolver,
            });
        });

        it('places an unclaimed key at its longest relation path', () => {
            expect(resolveWith({ item: [claim(['locale'])] })('user.attributes.app.theme')).toEqual({
                path: 'user',
                name: 'attributes.app.theme',
            });
            expect(resolveWith({})('name')).toEqual({ path: '', name: 'name' });
        });

        it('leaves a key of records without a schema a column', () => {
            const resolve = (name: string) => resolveKey(name, {
                resolvers: { user: [claim(['locale'])] },
                context: (path) => ({ path, calls: [] }),
                schemaOf: (path) => (path === '' ? 'item' : undefined),
                isRelationPath,
            });

            expect(resolve('user.locale')).toEqual({ path: 'user', name: 'locale' });
        });

        it('prefers the claim of the longer relation path', () => {
            const item = claim(['user.locale']);
            const user = claim(['locale']);

            expect(resolveWith({ item: [item], user: [user] })('user.locale').resolver).toBe(user);
        });

        it('refuses one key two resolvers of its schema claim', () => {
            expectFeature(() => resolveWith({ item: [claim(['locale']), claim(['locale'])] })('locale'), 'key-resolver:overlap');
        });
    });

    describe('defineComputedKey and defineRemoteKey', () => {
        it('answer a generic resolver serving a flat name or a prefix map', () => {
            const fullName = defineComputedKey({
                name: 'fullName',
                requires: ['first', 'last'],
                compute: (record) => `${record.first} ${record.last}`,
            });
            const weather = defineRemoteKey({
                name: 'weather.*',
                reference: ['lat', 'lon'],
                fetch: () => new Map(),
            });
            const key = (name: string) => ({ schema: 'user', name });

            expect(fullName.has(key('fullName'), undefined)).toBe(true);
            expect(fullName.keyMount!.names).toEqual(['fullName']);
            expect(weather.has(key('weather.humidity'), undefined)).toBe(true);
            expect(weather.keyMount!.prefix).toEqual('weather');
            expect(weather.filter).toBeUndefined();
        });

        it('refuses a name that is no undotted key or wildcard prefix', () => {
            for (const name of ['', 'user.fullName', 'a.*.b', '.*', '__proto__.*']) {
                expect(() => defineComputedKey({ name, compute: () => null }))
                    .toThrow(expect.objectContaining({ feature: 'key-resolver:name' }));
                expect(() => defineRemoteKey({ name, fetch: () => new Map() }))
                    .toThrow(expect.objectContaining({ feature: 'key-resolver:name' }));
            }
        });

        it('register in a map read by resolveKey like any resolver', () => {
            const fullName = defineComputedKey({ name: 'fullName', compute: () => null });
            const locale = claim(['locale']);

            expect(resolveKey('fullName', {
                resolvers: defineKeyResolvers({ user: [fullName] }),
                context: () => undefined,
                schemaOf: () => 'user',
            }).resolver).toBe(fullName);
            // a map of low-level resolvers type-checks alike.
            expect(resolveKey('locale', {
                resolvers: defineKeyResolvers({ user: [locale] }),
                context: (path) => ({ path, calls: [] }),
                schemaOf: () => 'user',
            }).resolver).toBe(locale);
        });
    });

    describe('defineKeyResolvers', () => {
        it('registers generic resolvers next to low-level resolvers', () => {
            const resolver = claim(['locale']);
            const fullName = defineComputedKey({ name: 'fullName', compute: () => null });
            const map = defineKeyResolvers({ user: [fullName, resolver] });

            expect(map).toEqual({ user: [fullName, resolver] });
        });

        it('freezes a copy of the lists by schema name', () => {
            const resolver = claim(['locale']);
            const list = [resolver];
            const map = defineKeyResolvers({ user: list });

            list.push(claim(['theme']));

            expect(map).toEqual({ user: [resolver] });
            expect(Object.isFrozen(map)).toBe(true);
            expect(Object.isFrozen(map.user)).toBe(true);
        });
    });

    describe('assertKeyUsage', () => {
        const resolve = resolveWith({ item: [claim(['locale', 'attributes.app.theme'])], user: [claim(['locale'])] });

        it('accepts a query reading claimed keys as fields and filters', () => {
            expect(() => assertKeyUsage(new Query({ fields: new Fields([new Field('locale'), new Field('user.locale')]) }), resolve)).not.toThrow();
        });

        it('refuses a sort by a claimed key', () => {
            expectTraced(() => assertKeyUsage(new Query({ sorts: new Sorts([new Sort('user.locale', 'ASC')]) }), resolve), 'sorts:key-resolver', ['user', 'locale']);

            expect(() => assertKeyUsage(new Query({ sorts: new Sorts([new Sort('user.name', 'ASC')]) }), resolve)).not.toThrow();
        });

        it('accepts a grouped sort by an output key that happens to name a claimed key', () => {
            const resolveCount = resolveWith({ item: [claim(['count'])] });

            expect(() => assertKeyUsage(new Query({
                groups: new Groups([new Group({
                    name: 'scope',
                    lowering: {
                        fn: undefined,
                        field: 'scope',
                        args: [],
                    },
                })]),
                aggregates: new Aggregates([new Aggregate({
                    name: 'count',
                    params: [],
                    lowering: {
                        fn: 'count',
                        field: undefined,
                        args: [],
                    },
                })]),
                sorts: new Sorts([new Sort('count', 'DESC')]),
            }), resolveCount)).not.toThrow();
        });

        it('refuses an include naming a claimed key: a key is no relation', () => {
            expectTraced(() => assertKeyUsage(new Query({ relations: new Relations([new Relation('attributes.app.theme')]) }), resolve), 'relations:key-resolver', ['attributes', 'app', 'theme']);
            expectTraced(() => assertKeyUsage(new Query({ relations: new Relations([new Relation('user.locale')]) }), resolve), 'relations:key-resolver', ['user', 'locale']);

            expect(() => assertKeyUsage(new Query({ relations: new Relations([new Relation('user'), new Relation('user.realm')]) }), resolve)).not.toThrow();

            // a hand-built include below a claimed key: the builder adds no parent relation.
            expectTraced(() => assertKeyUsage(new Query({ relations: new Relations([new Relation('locale.child')]) }), resolve), 'relations:key-resolver', ['locale']);
            expectTraced(() => assertKeyUsage(new Query({ relations: new Relations([new Relation('user.locale.child')]) }), resolve), 'relations:key-resolver', ['user', 'locale']);
        });

        it('refuses a group or a measure over a claimed key', () => {
            const lowering = (field: string) => ({
                fn: undefined, 
                field, 
                args: [], 
            });

            expectTraced(() => assertKeyUsage(new Query({ groups: new Groups([new Group({ name: 'locale', lowering: lowering('locale') })]) }), resolve), 'groups:key-resolver', ['locale']);

            expectTraced(() => assertKeyUsage(new Query({
                aggregates: new Aggregates([new Aggregate({
                    name: 'count',
                    params: ['locale'],
                    lowering: {
                        fn: 'count', 
                        field: 'locale', 
                        args: [], 
                    },
                })]),
            }), resolve), 'aggregates:key-resolver', ['locale']);
        });

        it('refuses a field condition reading a claimed key of the field\'s records, untraced', () => {
            // the condition comes from the server's own fields hook: a
            // configuration fault (500), no client error to trace.
            const error = expectFeature(() => assertKeyUsage(new Query({ fields: new Fields([new Field('user.email', undefined, eq('locale', 'de'))]) }), resolve), 'fields:condition-key-resolver');

            expect(error.issues).toEqual([]);

            // the operand of a dotted root key reads at the root, not
            // below the key's last dot.
            expectFeature(() => assertKeyUsage(new Query({ fields: new Fields([new Field('attributes.app.theme', undefined, eq('locale', 'de'))]) }), resolve), 'fields:condition-key-resolver');

            expect(() => assertKeyUsage(new Query({ fields: new Fields([new Field('user.email', undefined, eq('name', 'de'))]) }), resolve)).not.toThrow();
        });

        it('reads a field condition\'s operand only at the field\'s path and below', () => {
            const query = (name: string, operand: string) => new Query({ fields: new Fields([new Field(name, undefined, eq(operand, 'de'))]) });

            // the root key `user.locale` is no key of the `user` records,
            // which the operand `locale` of `user.email` reads.
            expect(() => assertKeyUsage(query('user.email', 'locale'), resolveWith({ item: [claim(['user.locale'])] }))).not.toThrow();

            // a relation of the field's records is reached from them.
            expectFeature(
                () => assertKeyUsage(query('user.email', 'realm.name'), resolveWith({ realm: [claim(['name'])] })),
                'fields:condition-key-resolver',
            );
        });

        it('ignores the condition of an excluded field', () => {
            // an excluded field is never projected, so its condition
            // never runs.
            const fields = new Fields([new Field('user.email', FieldOperator.EXCLUDE, eq('locale', 'de'))]);

            expect(() => assertKeyUsage(new Query({ fields }), resolve)).not.toThrow();
        });

        it('accepts a condition on a claimed key addressing the record itself', () => {
            const fields = new Fields([new Field('locale', undefined, eq(ITSELF, 'de'))]);

            expect(() => assertKeyUsage(new Query({ fields }), resolve)).not.toThrow();
        });
    });

    describe('the schema of a path', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'user' }));
        registry.add(defineSchema({ name: 'realm', schemaMapping: { members: 'user' } }));
        registry.add(defineSchema({ name: 'item' }));

        it('reads the schema of each relation path through the registry', () => {
            const schemaOf = createQuerySchemaNameLookup(undefined, { schema: 'item', registry });

            expect(schemaOf('')).toEqual('item');
            expect(schemaOf('user')).toEqual('user');
            expect(schemaOf('user.realm.members')).toEqual('user');
            // a relation the registry maps to no schema has none.
            expect(schemaOf('owner')).toBeUndefined();
            expect(schemaOf('owner.realm')).toBeUndefined();
        });

        it('reads the root alone without a registry, and none without a schema', () => {
            expect(createQuerySchemaNameLookup(undefined, { schema: 'item' })('')).toEqual('item');
            expect(createQuerySchemaNameLookup(undefined, { schema: 'item' })('user')).toBeUndefined();
            expect(createQuerySchemaNameLookup(undefined, { registry })('')).toBeUndefined();
            expect(createQuerySchemaNameLookup(undefined)('')).toBeUndefined();
            expect(createQuerySchemaNameLookup(new Query(), { schema: '' })('')).toBeUndefined();
        });

        it('reads the schema a query was parsed against before the fallback', () => {
            const query = new Query();

            stampQuerySchema(query, { schema: registry.get('user')!, registry });

            expect(createQuerySchemaNameLookup(query, { schema: 'item', registry })('')).toEqual('user');
            expect(createQuerySchemaNameLookup(query)('')).toEqual('user');
        });

        it('maps the relations of a parsed query through the schema object it was parsed against', () => {
            const query = new Query();

            // not registered, and the registered `item` maps no `author`.
            stampQuerySchema(query, { schema: defineSchema({ name: 'item', schemaMapping: { author: 'user' } }), registry });

            const schemaOf = createQuerySchemaNameLookup(query, { schema: 'item', registry });

            expect(schemaOf('')).toEqual('item');
            expect(schemaOf('author')).toEqual('user');
            // past the root, the related schemas resolve by name.
            expect(schemaOf('author.realm.members')).toEqual('user');
            expect(schemaOf('owner')).toBeUndefined();
        });

        it('names the root of a query parsed against a schema without a name by the fallback alone', () => {
            const query = new Query();

            stampQuerySchema(query, { schema: defineSchema({ schemaMapping: { author: 'user' } }), registry });

            const schemaOf = createQuerySchemaNameLookup(query);

            // the root has no schema, its relations still map.
            expect(schemaOf('')).toBeUndefined();
            expect(schemaOf('author')).toEqual('user');
            // the fallback names the root, the parse's schema its relations.
            expect(createQuerySchemaNameLookup(query, { schema: 'item', registry })('')).toEqual('item');
            expect(createQuerySchemaNameLookup(query, { schema: 'item', registry })('author')).toEqual('user');
        });

        it('carries the schema of the left query through a merge, else of the right one', () => {
            const left = new Query();
            const right = new Query();
            const item = defineSchema({ name: 'item', schemaMapping: { author: 'user' } });

            stampQuerySchema(right, { schema: item, registry });

            expect(createQuerySchemaNameLookup(mergeQueries(left, right))('author')).toEqual('user');

            stampQuerySchema(left, { schema: registry.get('user')!, registry });

            expect(createQuerySchemaNameLookup(mergeQueries(left, right))('')).toEqual('user');
            expect(createQuerySchemaNameLookup(mergeQueries(new Query(), new Query()))('')).toBeUndefined();
        });
    });
});
