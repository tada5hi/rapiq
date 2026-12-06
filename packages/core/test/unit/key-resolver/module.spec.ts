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
    createSchemaLookup,
    defineSchema,
    eq,
    mergeQueries,
    readQuerySchema,
    resolveKey,
} from '../../../src';
import { stampQuerySchema } from '../../../src/key-resolver/schema';
import { toScopedKeys } from '../../../src/key-resolver/module';
import type { IKeyResolver, ScopedKey } from '../../../src';

type Context = { calls: ScopedKey[] };

/**
 * A resolver claiming `names` on the relation paths `paths`.
 */
function claim(names: string[], paths: string[] = ['']) : IKeyResolver<Context> {
    return {
        has: (key, context) => {
            context.calls.push(key);

            return paths.includes(key.scope) && names.includes(key.name);
        },
        filter: () => undefined,
        planLoads: () => undefined,
        mount: () => undefined,
    };
}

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

describe('src/key-resolver', () => {
    describe('toScopedKeys', () => {
        it('reads an undotted key at the root', () => {
            expect(toScopedKeys('locale', { isRelationPath })).toEqual([{ scope: '', name: 'locale' }]);
        });

        it('reads a dotted key at the root without a relation path', () => {
            expect(toScopedKeys('attributes.app.theme')).toEqual([
                { scope: '', name: 'attributes.app.theme' },
            ]);
            expect(toScopedKeys('attributes.app.theme', { isRelationPath })).toEqual([
                { scope: '', name: 'attributes.app.theme' },
            ]);
        });

        it('reads the longest relation path first', () => {
            expect(toScopedKeys('user.realm.attributes.app', { isRelationPath })).toEqual([
                { scope: 'user.realm', name: 'attributes.app' },
                { scope: 'user', name: 'realm.attributes.app' },
                { scope: '', name: 'user.realm.attributes.app' },
            ]);
        });

        it('stops at the first head that is no relation path', () => {
            // `realm` alone is no relation path of the root.
            expect(toScopedKeys('realm.user.name', { isRelationPath })).toEqual([
                { scope: '', name: 'realm.user.name' },
            ]);
        });

        it('never splits at an empty segment', () => {
            expect(toScopedKeys('user.', { isRelationPath: () => true })).toEqual([{ scope: '', name: 'user.' }]);
            expect(toScopedKeys('.user', { isRelationPath: () => true })).toEqual([{ scope: '', name: '.user' }]);
        });
    });

    describe('resolveKey', () => {
        it('answers the reading a resolver claims, with its context', () => {
            const resolver = claim(['locale'], ['user']);
            const context : Context = { calls: [] };

            expect(resolveKey([resolver], 'user.locale', { context, isRelationPath })).toEqual({
                key: { scope: 'user', name: 'locale' },
                resolver,
            });
            expect(context.calls).toEqual([{ scope: 'user', name: 'locale' }]);
        });

        it('reads a dotted wildcard key at the root, never at its last dot', () => {
            const resolver = claim(['attributes.app.theme']);

            expect(resolveKey([resolver], 'attributes.app.theme', { context: { calls: [] }, isRelationPath })).toEqual({
                key: { scope: '', name: 'attributes.app.theme' },
                resolver,
            });
        });

        it('places an unclaimed key at its longest relation path', () => {
            const resolver = claim(['locale']);

            expect(resolveKey([resolver], 'user.attributes.app.theme', { context: { calls: [] }, isRelationPath })).toEqual({
                key: { scope: 'user', name: 'attributes.app.theme' },
                resolver: undefined,
            });
            expect(resolveKey([], 'name', { context: { calls: [] } })).toEqual({
                key: { scope: '', name: 'name' },
                resolver: undefined,
            });
        });

        it('prefers the claim of the longer relation path', () => {
            const root = claim(['user.locale']);
            const user = claim(['locale'], ['user']);

            expect(resolveKey([root, user], 'user.locale', { context: { calls: [] }, isRelationPath }).resolver).toBe(user);
        });

        it('refuses one reading two resolvers claim', () => {
            expectFeature(
                () => resolveKey([claim(['locale']), claim(['locale'])], 'locale', { context: { calls: [] } }),
                'key-resolver:overlap',
            );
        });
    });

    describe('assertKeyUsage', () => {
        const resolvers = [claim(['locale', 'attributes.app.theme']), claim(['locale'], ['user'])];
        const resolve = (name: string) => resolveKey(resolvers, name, { context: { calls: [] }, isRelationPath });

        it('accepts a query reading claimed keys as fields and filters', () => {
            expect(() => assertKeyUsage(new Query({ fields: new Fields([new Field('locale'), new Field('user.locale')]) }), resolve)).not.toThrow();
        });

        it('refuses a sort by a claimed key', () => {
            expectTraced(() => assertKeyUsage(new Query({ sorts: new Sorts([new Sort('user.locale', 'ASC')]) }), resolve), 'sorts:key-resolver', ['user', 'locale']);

            expect(() => assertKeyUsage(new Query({ sorts: new Sorts([new Sort('user.name', 'ASC')]) }), resolve)).not.toThrow();
        });

        it('accepts a grouped sort by an output key that happens to name a claimed key', () => {
            const counting = [claim(['count'])];
            const resolveCount = (name: string) => resolveKey(counting, name, { context: { calls: [] }, isRelationPath });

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

        it('reads a field condition\'s operand only in the field\'s scope and below', () => {
            const query = (name: string, operand: string) => new Query({ fields: new Fields([new Field(name, undefined, eq(operand, 'de'))]) });
            const resolveWith = (claims: IKeyResolver<Context>[]) => (name: string) => resolveKey(claims, name, {
                context: { calls: [] },
                isRelationPath,
            });

            // the root key `user.locale` is no key of the `user` records,
            // which the operand `locale` of `user.email` reads.
            expect(() => assertKeyUsage(query('user.email', 'locale'), resolveWith([claim(['user.locale'])]))).not.toThrow();

            // a relation of the field's records is reached from them.
            expectFeature(
                () => assertKeyUsage(query('user.email', 'realm.name'), resolveWith([claim(['name'], ['user.realm'])])),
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
            const schemaOf = createSchemaLookup({ schema: 'item', registry });

            expect(schemaOf('')).toEqual('item');
            expect(schemaOf('user')).toEqual('user');
            expect(schemaOf('user.realm.members')).toEqual('user');
            // a relation the registry maps to no schema has none.
            expect(schemaOf('owner')).toBeUndefined();
            expect(schemaOf('owner.realm')).toBeUndefined();
        });

        it('reads the root alone without a registry, and starts from a schema object', () => {
            expect(createSchemaLookup({ schema: 'item' })('')).toEqual('item');
            expect(createSchemaLookup({ schema: 'item' })('user')).toBeUndefined();
            expect(createSchemaLookup({ schema: registry.get('realm')!, registry })('members')).toEqual('user');
        });

        it('carries the schema of the left query through a merge, else of the right one', () => {
            const left = new Query();
            const right = new Query();

            stampQuerySchema(right, { schema: 'item', registry });

            expect(readQuerySchema(mergeQueries(left, right))).toEqual({ schema: 'item', registry });

            stampQuerySchema(left, { schema: 'user', registry });

            expect(readQuerySchema(mergeQueries(left, right))).toEqual({ schema: 'user', registry });
            expect(readQuerySchema(mergeQueries(new Query(), new Query()))).toBeUndefined();
        });
    });
});
