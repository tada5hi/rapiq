/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, KeyValueGate, ObjectLiteral } from '@rapiq/core';
import {
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    Pagination,
    Query,
    Relation,
    Relations,
    Sort,
    Sorts,
    and,
    contains,
    defineSchema,
    elemMatch,
    eq,
    flatKeyValueMount,
    gt,
    inArray,
    isBaseError,
    nestedKeyValueMount,
    not,
} from '@rapiq/core';
import type { IMetadata, PrismaKeyValueSource } from '../../src';
import { PrismaAdapter, assertSchemaMatchesModel, defineMetadata } from '../../src';
import { keyValueDatamodel } from '../data/datamodel';

const encode = (operand: unknown) => (typeof operand === 'string' ? { value: operand } : undefined);

const settings : PrismaKeyValueSource = {
    model: 'User',
    relation: 'settings',
    condition: eq('kind', 'setting'),
    mount: flatKeyValueMount(['locale', 'theme']),
    decode: (row) => row.value,
    encode,
};

const attributes : PrismaKeyValueSource = {
    model: 'User',
    relation: 'attributeRows',
    mount: nestedKeyValueMount('attributes'),
    decode: (row) => row.value,
    encode,
};

const sources = [settings, attributes];

// the side table's row filter for `settings`.
const kind = { kind: { equals: 'setting' } };

function createAdapter(model: string, keyValueSources = sources) {
    return new PrismaAdapter({
        provider: 'postgresql',
        metadata: defineMetadata(keyValueDatamodel, model),
        keyValueSources,
    });
}

function buildQuery(input: {
    relations?: (string | Relation)[],
    fields?: (string | Field)[],
    filters?: ICondition,
    sorts?: string[],
}) : Query {
    return new Query({
        relations: new Relations((input.relations || []).map((item) => (typeof item === 'string' ? new Relation(item) : item))),
        fields: new Fields((input.fields || []).map((item) => (typeof item === 'string' ? new Field(item) : item))),
        sorts: new Sorts((input.sorts || []).map((item) => new Sort(item))),
        ...(input.filters ? { filters: and(input.filters) } : {}),
    });
}

function expectFeature(fn: () => unknown, feature: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { code?: string }).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
    expect((error as { feature?: string }).feature).toEqual(feature);
}

function expectCode(fn: () => unknown, code: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { code?: string }).code).toEqual(code);
}

describe('src/key-value (key-value sources)', () => {
    describe('filters', () => {
        it('should render a served name of a to-one relation as a relation filter', () => {
            const { args } = createAdapter('Item').execute(buildQuery({ filters: eq('user.locale', 'de') }));

            expect(args).toEqual({
                where: {
                    user: {
                        is: {
                            settings: {
                                some: {
                                    AND: [
                                        kind,
                                        { name: 'locale' },
                                        { value: { equals: 'de', mode: 'insensitive' } },
                                    ],
                                },
                            },
                        },
                    },
                },
            });
        });

        it('should negate null-inclusively, a missing relation included', () => {
            const { args } = createAdapter('Item').execute(buildQuery({ filters: not(eq('user.locale', 'de')) }));

            expect(args.where).toEqual({
                OR: [
                    {
                        user: {
                            is: {
                                settings: {
                                    none: {
                                        AND: [
                                            kind,
                                            { name: 'locale' },
                                            { value: { equals: 'de', mode: 'insensitive' } },
                                        ],
                                    },
                                },
                            },
                        },
                    },
                    { NOT: { user: { is: {} } } },
                ],
            });
        });

        it('should check null on the stored value', () => {
            const row = { AND: [kind, { name: 'theme' }, { value: { not: null } }] };

            expect(createAdapter('User').execute(buildQuery({ fields: ['id'], filters: eq('theme', null) })).args.where)
                .toEqual({ settings: { none: row } });
            expect(createAdapter('User').execute(buildQuery({ fields: ['id'], filters: not(eq('theme', null)) })).args.where)
                .toEqual({ settings: { some: row } });
        });

        it('should treat a null member of in as a missing value', () => {
            const { args } = createAdapter('User').execute(buildQuery({ fields: ['id'], filters: inArray('locale', ['de', null]) }));

            expect(args.where).toEqual({
                OR: [
                    { settings: { some: { AND: [kind, { name: 'locale' }, { value: { equals: 'de', mode: 'insensitive' } }] } } },
                    { settings: { none: { AND: [kind, { name: 'locale' }, { value: { not: null } }] } } },
                ],
            });
        });

        it('should keep a case-sensitive key exact', () => {
            const adapter = new PrismaAdapter({
                provider: 'postgresql',
                metadata: defineMetadata(keyValueDatamodel, 'User'),
                keyValueSources: sources,
                caseSensitive: ['locale'],
            });

            expect(adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', 'de') })).args.where)
                .toEqual({ settings: { some: { AND: [kind, { name: 'locale' }, { value: { equals: 'de' } }] } } });
        });

        it('should bind any element of a to-many relation', () => {
            const { args } = createAdapter('Realm').execute(buildQuery({ filters: eq('users.locale', 'de') }));

            expect(args.where).toEqual({ users: { some: { settings: { some: { AND: [kind, { name: 'locale' }, { value: { equals: 'de', mode: 'insensitive' } }] } } } } });
        });

        it('should render a key of a key-value relation, dots kept', () => {
            const { args } = createAdapter('User').execute(buildQuery({ fields: ['id'], filters: eq('attributes.app.theme', 'dark') }));

            expect(args.where).toEqual({ attributeRows: { some: { AND: [{ name: 'app.theme' }, { value: { equals: 'dark', mode: 'insensitive' } }] } } });
        });

        it('should refuse an operand the source does not encode', () => {
            expectCode(() => createAdapter('Item').execute(buildQuery({ filters: eq('user.locale', 5) })), ErrorCode.KEY_VALUE_INVALID);
        });

        it('should refuse an operator without a key-value form', () => {
            for (const condition of [gt('user.locale', 'a'), contains('user.locale', 'd')]) {
                expectCode(() => createAdapter('Item').execute(buildQuery({ filters: condition })), ErrorCode.OPERATOR_UNSUPPORTED);
            }
        });

        it('should refuse a served name inside an elemMatch interior', () => {
            expectFeature(
                () => createAdapter('Realm').execute(buildQuery({ filters: elemMatch('users', eq('locale', 'de')) })),
                'filters:key-value-elem-match',
            );
        });

        it('should refuse an elemMatch over a key-value relation', () => {
            expectFeature(
                () => createAdapter('User').execute(buildQuery({ filters: elemMatch('attributes', eq('name', 'x')) })),
                'relations:key-value-join',
            );
        });
    });

    describe('fields', () => {
        it('should load every served name of an included relation, leaving the where alone', () => {
            const { args, pagination } = createAdapter('Item').execute(new Query({
                relations: new Relations([new Relation('user')]),
                pagination: new Pagination(2, 1),
            }));

            expect(args).toEqual({
                include: { user: { include: { settings: { where: { AND: [kind, { name: { in: ['locale', 'theme'] } }] } } } } },
                take: 2,
                skip: 1,
            });
            expect(pagination).toEqual({ limit: 2, offset: 1 });
        });

        it('should narrow a relation to the requested served names', () => {
            const { args } = createAdapter('Item').execute(buildQuery({ relations: ['user'], fields: ['title', 'user.locale'] }));

            expect(args).toEqual({
                select: {
                    title: true,
                    user: { select: { settings: { where: { AND: [kind, { name: { in: ['locale'] } }] } } } },
                },
            });
        });

        it('should load a requested served name of a relation without an include', () => {
            const { args } = createAdapter('Item').execute(buildQuery({ fields: ['title', 'user.theme'] }));

            expect(args.select).toEqual({
                title: true,
                user: { select: { settings: { where: { AND: [kind, { name: { in: ['theme'] } }] } } } },
            });
        });

        it('should subtract an excluded served name', () => {
            const { args } = createAdapter('Item').execute(buildQuery({
                relations: ['user'],
                fields: [new Field('user.theme', FieldOperator.EXCLUDE)],
            }));

            expect(args.include).toEqual({ user: { include: { settings: { where: { AND: [kind, { name: { in: ['locale'] } }] } } } } });
        });

        it('should load nothing for a relation joined by a filter only', () => {
            const { args } = createAdapter('Item').execute(buildQuery({ fields: ['title'], filters: eq('user.locale', 'de') }));

            expect(args.select).toEqual({ title: true });
        });

        it('should load no root name for column picks only', () => {
            expect(createAdapter('User').execute(buildQuery({ fields: ['id'] })).args).toEqual({ select: { id: true } });
        });

        it('should load the same owner at two paths', () => {
            const { args } = createAdapter('User').execute(buildQuery({
                relations: ['realm', 'realm.users'],
                fields: ['id', 'locale', 'realm.users.theme'],
            }));

            expect(args.select).toEqual({
                id: true,
                settings: { where: { AND: [kind, { name: { in: ['locale'] } }] } },
                realm: { include: { users: { select: { settings: { where: { AND: [kind, { name: { in: ['theme'] } }] } } } } } },
            });
        });

        it('should include a key-value relation from its source rows', () => {
            const whole = createAdapter('User').execute(buildQuery({ relations: ['attributes'], fields: ['id'] }));

            expect(whole.args.select).toEqual({ id: true, attributeRows: true });

            const named = createAdapter('User').execute(buildQuery({ fields: ['id', 'attributes.app.theme'] }));

            expect(named.args.select).toEqual({ id: true, attributeRows: { where: { name: { in: ['app.theme'] } } } });

            const excluded = createAdapter('User').execute(buildQuery({
                relations: ['attributes'],
                fields: ['id', new Field('attributes.department', FieldOperator.EXCLUDE)],
            }));

            expect(excluded.args.select).toEqual({ id: true, attributeRows: { where: { name: { notIn: ['department'] } } } });
        });

        it('should refuse a relation below a key-value relation', () => {
            expectFeature(() => createAdapter('User').execute(buildQuery({ relations: ['attributes.x'] })), 'relations:key-value-child');
        });

        it('should refuse a relation requested alongside a source with a row condition', () => {
            expectFeature(
                () => createAdapter('User').execute(buildQuery({ relations: ['settings'] })),
                'key-value:relation-selected',
            );
        });
    });

    describe('hydrate', () => {
        it('should mount onto each scope entity and drop the source relation', () => {
            const adapter = createAdapter('Realm');
            const { hydrate } = adapter.execute(buildQuery({ relations: ['users'] }));

            const records : ObjectLiteral[] = [
                {
                    id: 1,
                    users: [
                        { id: 1, settings: [{ name: 'locale', value: 'de' }] },
                        { id: 2, settings: [] },
                    ],
                },
                { id: 2, users: [] },
            ];

            expect(hydrate(records)).toBeUndefined();
            expect(records).toEqual([
                {
                    id: 1,
                    users: [
                        {
                            id: 1, 
                            locale: 'de', 
                            theme: null, 
                        },
                        {
                            id: 2, 
                            locale: null, 
                            theme: null, 
                        },
                    ],
                },
                { id: 2, users: [] },
            ]);
        });

        it('should skip a missing to-one relation', () => {
            const { hydrate } = createAdapter('Item').execute(buildQuery({ relations: ['user'] }));
            const records : ObjectLiteral[] = [{ id: 1, user: null }, { id: 2, user: { id: 7, settings: [{ name: 'theme', value: 'dark' }] } }];

            hydrate(records);

            expect(records).toEqual([{ id: 1, user: null }, {
                id: 2,
                user: {
                    id: 7, 
                    locale: null, 
                    theme: 'dark', 
                }, 
            }]);
        });

        it('should keep a source relation the query requests itself', () => {
            const plain = { ...settings, condition: undefined };
            const adapter = createAdapter('User', [plain]);
            const { args, hydrate } = adapter.execute(buildQuery({ relations: ['settings'], fields: ['id', 'locale', 'settings.name'] }));

            expect(args.select).toEqual({ id: true, settings: { select: { name: true, value: true } } });

            const records : ObjectLiteral[] = [{ id: 1, settings: [{ name: 'locale', value: 'de' }, { name: 'other', value: 'x' }] }];

            hydrate(records);

            expect(records).toEqual([{
                id: 1,
                locale: 'de',
                // the value the mount forced in is not the query's.
                settings: [{ name: 'locale' }, { name: 'other' }],
            }]);
        });

        it('should strip the forced key and value of a source relation narrowed to other fields', () => {
            const plain = { ...settings, condition: undefined };
            const { hydrate } = createAdapter('User', [plain]).execute(buildQuery({ relations: ['settings'], fields: ['id', 'locale', 'settings.id'] }));
            const records : ObjectLiteral[] = [{
                id: 1,
                settings: [{
                    id: 7, 
                    name: 'locale', 
                    value: 'de', 
                }], 
            }];

            hydrate(records);

            expect(records).toEqual([{
                id: 1, 
                locale: 'de', 
                settings: [{ id: 7 }], 
            }]);
        });

        it('should force the key and value into a source relation with deeper picks only', () => {
            const plain = { ...settings, condition: undefined };
            const { args, hydrate } = createAdapter('User', [plain]).execute(buildQuery({ fields: ['id', 'locale', 'settings.user.id'] }));

            expect(JSON.stringify(args)).toContain('"name":true');
            expect(JSON.stringify(args)).toContain('"value":true');

            const records : ObjectLiteral[] = [{
                id: 1,
                settings: [{
                    name: 'locale', 
                    value: 'de', 
                    user: { id: 1 }, 
                }], 
            }];

            hydrate(records);

            expect(records).toEqual([{
                id: 1, 
                locale: 'de', 
                settings: [{ user: { id: 1 } }], 
            }]);
        });

        it('should apply the key gate of a served key-value relation', async () => {
            const gate : KeyValueGate = (keys) => keys.filter((key) => key !== 'attributes.secret');
            const { hydrate } = createAdapter('User').execute(buildQuery({ relations: [new Relation('attributes', gate)], fields: ['id'] }));
            const records : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'secret', value: 's' }, { name: 'app.theme', value: 'dark' }] }, { id: 2, attributeRows: [] }];

            expect(hydrate(records)).toBeUndefined();
            expect(records).toEqual([{ id: 1, attributes: { 'app.theme': 'dark' } }, { id: 2, attributes: {} }]);

            const asyncGate : KeyValueGate = async (keys) => keys.filter((key) => key === 'attributes.secret');
            const output = createAdapter('User').execute(buildQuery({ relations: [new Relation('attributes', asyncGate)], fields: ['id'] }));
            const pending : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'secret', value: 's' }, { name: 'app.theme', value: 'dark' }] }];
            const result = output.hydrate(pending);

            expect(result).toBeInstanceOf(Promise);

            await result;

            expect(pending).toEqual([{ id: 1, attributes: { secret: 's' } }]);
        });

        it('should still refuse a key gate no source serves', () => {
            const gate : KeyValueGate = (keys) => keys;

            expectFeature(
                () => createAdapter('User', [settings]).execute(buildQuery({ relations: [new Relation('attributes', gate)] })),
                'relations:key-value-gate',
            );
        });
    });

    describe('refusals', () => {
        it('should refuse a sort on a served name', () => {
            expectFeature(() => createAdapter('Item').execute(buildQuery({ sorts: ['user.locale'] })), 'sorts:key-value');
        });

        it('should refuse a field gate reading a served name', () => {
            expectFeature(() => createAdapter('Item').execute(buildQuery({
                relations: ['user'],
                fields: [new Field('user.email', undefined, eq('locale', 'de'))],
            })), 'fields:condition-key-value');
        });

        it('should refuse a served name the owner model stores itself', () => {
            expectFeature(() => createAdapter('Item', [{ ...settings, mount: flatKeyValueMount(['email']) }]), 'key-value:overlap');
            expectFeature(() => createAdapter('Item', [
                settings,
                { ...attributes, mount: flatKeyValueMount(['locale']) },
            ]), 'key-value:overlap');
        });

        it('should refuse two sources of one model reading one relation', () => {
            expectFeature(() => createAdapter('Item', [settings, { ...settings, mount: flatKeyValueMount(['other']) }]), 'key-value:relation-shared');
        });

        it('should refuse sources of several owners without getModel', () => {
            const base = defineMetadata(keyValueDatamodel, 'User');
            const metadata : IMetadata = {
                isRelation: (path) => base.isRelation(path),
                isToMany: (path) => base.isToMany(path),
                isString: (path) => base.isString(path),
                isNullable: (path) => base.isNullable(path),
            };

            // the root is unknown: a source of another owner would render
            // its relation on a root lacking it.
            expectFeature(() => new PrismaAdapter({
                provider: 'postgresql',
                metadata,
                keyValueSources: [settings, {
                    ...settings, 
                    model: 'Item', 
                    mount: flatKeyValueMount(['color']), 
                }],
            }), 'key-value:owner-unresolved');
        });

        it('should serve the root only without getModel', () => {
            const base = defineMetadata(keyValueDatamodel, 'User');
            const metadata : IMetadata = {
                isRelation: (path) => base.isRelation(path),
                isToMany: (path) => base.isToMany(path),
                isString: (path) => base.isString(path),
                isNullable: (path) => base.isNullable(path),
            };
            const adapter = new PrismaAdapter({
                provider: 'postgresql', 
                metadata, 
                keyValueSources: [settings], 
            });

            expect(adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', 'de') })).args.where)
                .toEqual({ settings: { some: { AND: [kind, { name: 'locale' }, { value: { equals: 'de', mode: 'insensitive' } }] } } });

            // `realm.users.locale` is no served key here: a column path.
            expect(adapter.execute(buildQuery({ fields: ['id'], filters: eq('realm.users.locale', 'de') })).args.where)
                .not.toHaveProperty('realm.is.users.some.settings');
        });
    });

    describe('assertSchemaMatchesModel', () => {
        it('should accept served names and a served key-value relation of the model', () => {
            const schema = defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id', 'locale', 'attributes.app.theme'] },
                filters: { allowed: ['locale'] },
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            });

            expect(() => assertSchemaMatchesModel(schema, keyValueDatamodel, 'User', { keyValueSources: sources })).not.toThrow();

            // a source of another model serves nothing here.
            expect(() => assertSchemaMatchesModel(schema, keyValueDatamodel, 'User', { keyValueSources: [{ ...attributes, model: 'Item' }] })).toThrow();
        });

        it('should report a served name as a sort key', () => {
            const schema = defineSchema<any>({ name: 'user', sorts: { allowed: ['locale'] } });

            try {
                assertSchemaMatchesModel(schema, keyValueDatamodel, 'User', { keyValueSources: sources });
                expect.unreachable();
            } catch (error: any) {
                expect(error.keys).toEqual(['locale']);
            }
        });
    });
});
