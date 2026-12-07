/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import {
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    ITSELF,
    Pagination,
    Query,
    Relation,
    Relations,
    Sort,
    Sorts,
    and,
    contains,
    defineComputedKey,
    defineRemoteKey,
    defineSchema,
    elemMatch,
    eq,
    gt,
    inArray,
    isBaseError,
    not,
    regex,
    startsWith,
} from '@rapiq/core';
import type { IMetadata, KeyRelationResolverOptions, PrismaKeyResolver } from '../../src';
import {
    PrismaAdapter,
    assertSchemaMatchesModel,
    buildModelSchemaName,
    defineMetadata,
    defineSchemaRegistryWithDatamodel,
    defineSchemaWithModel,
    keyRelationResolver,
} from '../../src';
import { keyValueDatamodel } from '../data/datamodel';

const encode = (operand: unknown) => (typeof operand === 'string' ? { value: operand } : undefined);

const settings : KeyRelationResolverOptions = {
    relation: 'settings',
    condition: eq('kind', 'setting'),
    keys: ['locale', 'theme'],
    encode,
};

const attributes : KeyRelationResolverOptions = {
    relation: 'attributeRows',
    prefix: 'attributes',
    encode,
};

const resolvers = () => [keyRelationResolver(settings), keyRelationResolver(attributes)];

// the row filter of `settings`.
const kind = { kind: { equals: 'setting' } };

/**
 * The schemas of the models, the relations mapped to the schemas of
 * their models.
 */
const registry = defineSchemaRegistryWithDatamodel(keyValueDatamodel);

/**
 * An adapter of `model` serving `keyResolvers` on every user a query
 * reaches.
 */
function createAdapter(model: string, keyResolvers: PrismaKeyResolver[] = resolvers()) {
    return new PrismaAdapter({
        provider: 'postgresql',
        metadata: defineMetadata(keyValueDatamodel, model),
        keyResolvers: { user: keyResolvers },
        schema: buildModelSchemaName(model),
        registry,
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

describe('src/key-value (keyRelationResolver)', () => {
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
                keyResolvers: { user: resolvers() },
                schema: 'user',
                caseSensitive: ['locale'],
            });

            expect(adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', 'de') })).args.where)
                .toEqual({ settings: { some: { AND: [kind, { name: 'locale' }, { value: { equals: 'de' } }] } } });
        });

        it('should compare the filter field exactly, the null check reading the value field', () => {
            const hashed = [keyRelationResolver({
                ...settings,
                filterField: 'hash',
                encode: (operand) => ({ value: `h:${String(operand).toLowerCase()}`, fold: false }),
            })];
            const { args } = createAdapter('User', hashed).execute(buildQuery({ fields: ['id'], filters: inArray('locale', ['DE', null]) }));

            expect(args.where).toEqual({
                OR: [
                    { settings: { some: { AND: [kind, { name: 'locale' }, { hash: { equals: 'h:de' } }, { value: { not: null } }] } } },
                    { settings: { none: { AND: [kind, { name: 'locale' }, { value: { not: null } }] } } },
                ],
            });
        });

        it('should bind any element of a to-many relation', () => {
            const { args } = createAdapter('Realm').execute(buildQuery({ filters: eq('users.locale', 'de') }));

            expect(args.where).toEqual({ users: { some: { settings: { some: { AND: [kind, { name: 'locale' }, { value: { equals: 'de', mode: 'insensitive' } }] } } } } });
        });

        it('should factor a served name and a column of one element into one scope', () => {
            const { args } = createAdapter('Realm').execute(buildQuery({ filters: and(eq('users.locale', 'de'), eq('users.id', 1)) }));

            expect(args.where).toEqual({
                users: {
                    some: {
                        AND: [
                            { settings: { some: { AND: [kind, { name: 'locale' }, { value: { equals: 'de', mode: 'insensitive' } }] } } },
                            { id: { equals: 1 } },
                        ],
                    },
                },
            });
        });

        it('should render a key of a wildcard prefix, dots kept', () => {
            const { args } = createAdapter('User').execute(buildQuery({ fields: ['id'], filters: eq('attributes.app.theme', 'dark') }));

            expect(args.where).toEqual({ attributeRows: { some: { AND: [{ name: 'app.theme' }, { value: { equals: 'dark', mode: 'insensitive' } }] } } });
        });

        it('should refuse an operand the resolver does not encode', () => {
            expectCode(() => createAdapter('Item').execute(buildQuery({ filters: eq('user.locale', 5) })), ErrorCode.KEY_VALUE_INVALID);
        });

        it('should read an operand of a date value field as an instant, refusing a malformed one', () => {
            const adapter = new PrismaAdapter({
                provider: 'postgresql',
                metadata: defineMetadata({
                    models: keyValueDatamodel.models.map((model) => (model.name === 'UserSetting' ? {
                        ...model,
                        fields: model.fields.map((field) => (field.name === 'value' ? { ...field, type: 'DateTime' } : field)),
                    } : model)),
                }, 'User'),
                keyResolvers: { user: resolvers() },
                schema: 'user',
            });

            expectCode(() => adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', 'not a date') })), ErrorCode.KEY_VALUE_INVALID);
            expectCode(() => adapter.execute(buildQuery({ fields: ['id'], filters: inArray('locale', ['2024-01-02', 'nope']) })), ErrorCode.KEY_VALUE_INVALID);

            const { args } = adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', '2024-01-02T00:00:00.000Z') }));

            expect(args.where).toEqual({ settings: { some: { AND: [kind, { name: 'locale' }, { value: { equals: new Date('2024-01-02T00:00:00.000Z') } }] } } });
        });

        it('should refuse an operator without a key-value form', () => {
            for (const condition of [gt('user.locale', 'a'), contains('user.locale', 'd')]) {
                expectCode(() => createAdapter('Item').execute(buildQuery({ filters: condition })), ErrorCode.OPERATOR_UNSUPPORTED);
            }

            // a prefix is no list of elements.
            expectCode(
                () => createAdapter('User').execute(buildQuery({ filters: elemMatch('attributes', eq('name', 'x')) })),
                ErrorCode.OPERATOR_UNSUPPORTED,
            );
        });

        it('should refuse a filter on the prefix itself', () => {
            expectFeature(
                () => createAdapter('User').execute(buildQuery({ filters: eq('attributes', 'x') })),
                'filters:key-resolver-prefix',
            );
        });

        it('should refuse a served name inside an elemMatch interior', () => {
            expectFeature(
                () => createAdapter('Realm').execute(buildQuery({ filters: elemMatch('users', eq('locale', 'de')) })),
                'filters:key-resolver-elem-match',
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

        it('should keep the load of a relation the fieldset picks whole', () => {
            const cases : [string[], string[], ObjectLiteral][] = [
                [['user'], ['locale', 'theme'], { locale: 'de', theme: null }],
                [['user', 'user.locale'], ['locale'], { locale: 'de' }],
            ];

            for (const [fields, names, mounted] of cases) {
                const { args, hydrate } = createAdapter('Item').execute(buildQuery({ relations: ['user'], fields }));

                // `include` keeps every scalar of the whole pick.
                expect(args).toEqual({ select: { user: { include: { settings: { where: { AND: [kind, { name: { in: names } }] } } } } } });

                const records : ObjectLiteral[] = [{ user: { id: 7, settings: [{ name: 'locale', value: 'de' }] } }];

                hydrate(records);

                expect(records).toEqual([{ user: { id: 7, ...mounted } }]);
            }
        });

        it('should select a required field named like an inherited member, and drop it after the loads', () => {
            const resolver : PrismaKeyResolver = {
                has: (key) => key.name === 'code',
                planLoads: (request) => (request.keys.length > 0 ? [{ requires: ['toString'] }] : []),
                mount: (entities) => {
                    for (const entity of entities) {
                        entity.code = entity.toString;
                    }
                },
            };
            const { args, hydrate } = createAdapter('User', [resolver]).execute(buildQuery({ fields: ['id', 'code'] }));
            const records : ObjectLiteral[] = [{ id: 1, toString: 'stored' }];

            expect(args.select).toEqual({ id: true, toString: true });

            hydrate(records);

            expect(records).toEqual([{ id: 1, code: 'stored' }]);
            expect(Object.hasOwn(records[0]!, 'toString')).toBe(false);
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

        it('should load the keys of one schema at two paths', () => {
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

        it('should read a whole prefix, a named key and an exclusion from the rows', () => {
            const whole = createAdapter('User').execute(buildQuery({ fields: ['id', 'attributes'] }));

            expect(whole.args.select).toEqual({ id: true, attributeRows: true });

            const named = createAdapter('User').execute(buildQuery({ fields: ['id', 'attributes.app.theme'] }));

            expect(named.args.select).toEqual({ id: true, attributeRows: { where: { name: { in: ['app.theme'] } } } });

            // an exclusion never narrows the load: `notIn` under a
            // case-insensitive collation would drop `DEPARTMENT` too.
            const excluded = createAdapter('User').execute(buildQuery({ fields: ['id', 'attributes', new Field('attributes.department', FieldOperator.EXCLUDE)] }));

            expect(excluded.args.select).toEqual({ id: true, attributeRows: true });

            const records : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'department', value: 'sales' }, { name: 'DEPARTMENT', value: 'ops' }] }];

            excluded.hydrate(records);

            expect(records).toEqual([{ id: 1, attributes: { DEPARTMENT: 'ops' } }]);
        });

        it('should project the operands of a field condition on a key from the record it belongs to', () => {
            const root = createAdapter('User').execute(buildQuery({ fields: ['id', new Field('attributes.app.theme', undefined, eq('email', 'x'))] }));

            expect(root.args.select).toEqual({
                id: true,
                email: true,
                attributeRows: { where: { name: { in: ['app.theme'] } } },
            });

            const nested = createAdapter('Item').execute(buildQuery({ fields: ['id', new Field('user.attributes.app.theme', undefined, eq('email', 'x'))] }));

            expect(nested.args.select).toEqual({
                id: true,
                user: { select: { email: true, attributeRows: { where: { name: { in: ['app.theme'] } } } } },
            });
        });

        it('should never load a prefix for a read without a fieldset', () => {
            expect(createAdapter('User').execute(buildQuery({})).args)
                .toEqual({ include: { settings: { where: { AND: [kind, { name: { in: ['locale', 'theme'] } }] } } } });
        });

        it('should never narrow the load of a whole-prefix read by its name suffix condition', () => {
            const condition = not(eq(ITSELF, 'salary'));
            const { args } = createAdapter('User').execute(buildQuery({ fields: ['id', new Field('attributes', undefined, undefined, startsWith(ITSELF, 'app.')), new Field('attributes', undefined, undefined, condition)] }));

            // the post-fetch pass hides the keys: a negation under a
            // case-insensitive collation would drop a case variant.
            expect(args.select).toEqual({ id: true, attributeRows: true });
        });

        it('should accept a name suffix condition the connector cannot render: it is never rendered', () => {
            const { args } = createAdapter('User').execute(buildQuery({ fields: ['id', new Field('attributes', undefined, undefined, regex(ITSELF, '^app'))] }));

            expect(args.select).toEqual({ id: true, attributeRows: true });
        });

        it('should refuse an include of a served prefix: the prefix is no relation', () => {
            expectFeature(() => createAdapter('User').execute(buildQuery({ relations: ['attributes'], fields: ['id'] })), 'relations:key-resolver');
            expectFeature(() => createAdapter('User').execute(buildQuery({ relations: ['attributes.department'] })), 'relations:key-resolver');
        });

        it('should refuse a query selecting the relation of rows itself', () => {
            const plain = [keyRelationResolver({ ...settings, condition: undefined })];

            expectFeature(() => createAdapter('User').execute(buildQuery({ relations: ['settings'] })), 'key-value:relation-selected');
            expectFeature(() => createAdapter('User', plain).execute(buildQuery({ relations: ['settings'] })), 'key-value:relation-selected');
            expectFeature(() => createAdapter('User', plain).execute(buildQuery({ fields: ['id', 'locale', 'settings.name'] })), 'key-value:relation-selected');
            expectFeature(() => createAdapter('User', plain).execute(buildQuery({ fields: ['id', 'locale', 'settings.user.id'] })), 'key-value:relation-selected');
        });

        it('should refuse a base selecting the relation of rows of a load', () => {
            expectFeature(
                () => createAdapter('User').execute(buildQuery({ fields: ['id', 'locale'] }), { base: { select: { id: true, settings: true } } }),
                'key-value:relation-selected',
            );
            expectFeature(
                () => createAdapter('User').execute(buildQuery({ fields: ['id', 'attributes'] }), { base: { include: { attributeRows: { where: { name: 'x' } } } } }),
                'key-value:relation-selected',
            );
            expectFeature(
                () => createAdapter('Realm').execute(buildQuery({ relations: ['users'] }), { base: { include: { users: { include: { settings: true } } } } }),
                'key-value:relation-selected',
            );
        });

        it('should leave a relation of rows the base selects alone when no load reads it', () => {
            // a read without a fieldset never loads a prefix.
            const { args, hydrate } = createAdapter('User', [keyRelationResolver(attributes)])
                .execute(buildQuery({}), { base: { include: { attributeRows: true } } });

            expect(args).toEqual({ include: { attributeRows: true } });

            const records : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'a', value: 'x' }] }];

            hydrate(records);

            expect(records).toEqual([{ id: 1, attributeRows: [{ name: 'a', value: 'x' }] }]);
        });
    });

    describe('hydrate', () => {
        it('should mount onto each entity of its path and drop the relation of rows', () => {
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

        it('should mount a prefix as a map, every loaded key kept', () => {
            const { hydrate } = createAdapter('User').execute(buildQuery({ fields: ['id', new Field('attributes', undefined, undefined, startsWith(ITSELF, 'app.'))] }));
            const records : ObjectLiteral[] = [
                { id: 1, attributeRows: [{ name: 'app.theme', value: 'dark' }, { name: 'APP.secret', value: 's' }] },
                { id: 2, attributeRows: [] },
            ];

            hydrate(records);

            // the post-fetch pass hides what the condition fails.
            expect(records).toEqual([
                { id: 1, attributes: { 'app.theme': 'dark', 'APP.secret': 's' } },
                { id: 2, attributes: {} },
            ]);
        });

        it('should mount only the exact requested names of a named read', () => {
            const { hydrate } = createAdapter('User').execute(buildQuery({ fields: ['id', 'attributes.department'] }));
            // a case-insensitive collation answers `in` with a case variant.
            const records : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'DEPARTMENT', value: 'ops' }, { name: 'department', value: 'sales' }] }];

            hydrate(records);

            expect(records).toEqual([{ id: 1, attributes: { department: 'sales' } }]);
        });

        it('should make a repeated hydrate of the same records a no-op', () => {
            const { hydrate } = createAdapter('User').execute(buildQuery({ fields: ['id', 'locale', 'attributes'] }));
            const records : ObjectLiteral[] = [{
                id: 1,
                settings: [{ name: 'locale', value: 'de' }],
                attributeRows: [{ name: 'a', value: 'x' }],
            }];

            hydrate(records);
            hydrate(records);

            expect(records).toEqual([{
                id: 1,
                locale: 'de',
                attributes: { a: 'x' },
            }]);

            // another page is hydrated by the same step.
            const page : ObjectLiteral[] = [{
                id: 2, 
                settings: [], 
                attributeRows: [], 
            }];

            hydrate(page);

            expect(page).toEqual([{
                id: 2,
                locale: null,
                attributes: {},
            }]);
        });

        it('should decode a row', () => {
            const { hydrate } = createAdapter('User', [keyRelationResolver({ ...settings, decode: (row) => `${row.value}!` })])
                .execute(buildQuery({ fields: ['id', 'locale'] }));
            const records : ObjectLiteral[] = [{ id: 1, settings: [{ name: 'locale', value: 'de' }] }];

            hydrate(records);

            expect(records).toEqual([{ id: 1, locale: 'de!' }]);
        });
    });

    describe('refusals', () => {
        it('should refuse a sort on a served name', () => {
            expectFeature(() => createAdapter('Item').execute(buildQuery({ sorts: ['user.locale'] })), 'sorts:key-resolver');
        });

        it('should refuse a field condition reading a served name', () => {
            expectFeature(() => createAdapter('Item').execute(buildQuery({
                relations: ['user'],
                fields: [new Field('user.email', undefined, eq('locale', 'de'))],
            })), 'fields:condition-key-resolver');
        });

        it('should refuse a field condition reading the relation of rows of a load', () => {
            // `email` is hidden on a user holding a blocked setting. The
            // load of `locale` narrows `settings` to the locale row, so a
            // blocked `theme` row would be invisible to the condition, and
            // `hydrate` removes the relation before the post-fetch pass.
            const blocked = new Field('email', undefined, not(eq('settings.value', 'blocked')));
            const records : ObjectLiteral[] = [{
                id: 1,
                email: 'a@example.com',
                settings: [{ name: 'locale', value: 'de' }, { name: 'theme', value: 'blocked' }],
            }];

            expectFeature(() => createAdapter('User').execute(buildQuery({ fields: ['id', 'locale', blocked] })), 'key-value:relation-selected');
            expectFeature(() => createAdapter('Item').execute(buildQuery({
                relations: ['user'],
                fields: ['id', 'user.locale', new Field('user.email', undefined, elemMatch('settings', eq('value', 'blocked')))],
            })), 'key-value:relation-selected');

            // without a load of the relation the condition reads every row.
            const { args, hydrate } = createAdapter('User').execute(buildQuery({ fields: ['id', blocked] }));

            expect(args.select).toEqual({
                id: true, 
                email: true, 
                settings: { select: { value: true } }, 
            });
            expect(hydrate(records)).toBeUndefined();
            expect(records[0]!.settings).toHaveLength(2);
        });

        it('should refuse a served name the model of its records stores itself when it is read', () => {
            const adapter = createAdapter('Item', [keyRelationResolver({ ...settings, keys: ['email'] })]);

            expectFeature(() => adapter.execute(buildQuery({ fields: ['id', 'user.email'] })), 'key-resolver:overlap');
        });

        it('should refuse a served name the model stores itself when its records are read whole', () => {
            const adapter = createAdapter('User', [keyRelationResolver({ ...settings, keys: ['email', 'theme'] })]);

            // the load would overwrite every email with the rows of `email`.
            expectFeature(() => adapter.execute(buildQuery({})), 'key-resolver:overlap');
            expectFeature(() => createAdapter('Item', [keyRelationResolver({ ...settings, keys: ['email'] })])
                .execute(buildQuery({ relations: ['user'] })), 'key-resolver:overlap');
        });

        it('should refuse two resolvers of one schema serving one name', () => {
            expectFeature(() => createAdapter('Item', [
                keyRelationResolver(settings),
                keyRelationResolver({
                    ...attributes, 
                    prefix: undefined, 
                    keys: ['locale'], 
                }),
            ]), 'key-value:overlap');
        });

        it('should refuse two resolvers of one schema reading one relation', () => {
            expectFeature(() => createAdapter('Item', [
                keyRelationResolver(settings),
                keyRelationResolver({ ...settings, keys: ['other'] }),
            ]), 'key-value:relation-shared');
        });

        it('should require a metadata naming the model of a relation path and its fields', () => {
            const base = defineMetadata(keyValueDatamodel, 'User');
            const metadata : IMetadata = {
                isRelation: (path) => base.isRelation(path),
                isToMany: (path) => base.isToMany(path),
                isString: (path) => base.isString(path),
                isNullable: (path) => base.isNullable(path),
            };

            expectFeature(() => new PrismaAdapter({
                provider: 'postgresql',
                metadata,
                keyResolvers: { user: [keyRelationResolver(settings)] },
            }), 'key-resolver:metadata');
            expectFeature(() => new PrismaAdapter({
                provider: 'postgresql',
                metadata: { ...metadata, getModel: (path) => base.getModel(path) },
                keyResolvers: { user: [keyRelationResolver(settings)] },
            }), 'key-resolver:metadata');

            // without key resolvers, neither is needed.
            expect(() => new PrismaAdapter({ provider: 'postgresql', metadata })).not.toThrow();
        });

        it('should ignore a resolver whose schema the query never reaches', () => {
            const adapter = new PrismaAdapter({
                provider: 'postgresql',
                metadata: defineMetadata(keyValueDatamodel, 'Item'),
                keyResolvers: { realm: [keyRelationResolver({ ...settings, relation: 'users' })] },
                schema: 'item',
                registry,
            });

            expect(adapter.execute(buildQuery({ fields: ['id', 'title'] })).args).toEqual({ select: { id: true, title: true } });
        });
    });

    describe('assertSchemaMatchesModel', () => {
        it('should accept served names and a served wildcard of the model', () => {
            const schema = defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id', 'locale', 'attributes.*'] },
                filters: { allowed: ['locale', 'attributes.*'] },
            });

            expect(() => assertSchemaMatchesModel(schema, keyValueDatamodel, 'User', { keyResolvers: { user: resolvers() } })).not.toThrow();

            // a resolver of another schema serves nothing here.
            expect(() => assertSchemaMatchesModel(schema, keyValueDatamodel, 'User', { keyResolvers: { item: [keyRelationResolver(attributes)] } })).toThrow();
        });

        it('should accept the names of the declared keys of the schema', () => {
            const schema = defineSchema<any>({ name: 'user', fields: { allowed: ['id', 'fullName', 'weather.*'] } });
            const keyResolvers = { user: [defineComputedKey({ name: 'fullName', compute: () => null }), defineRemoteKey({ name: 'weather.*', fetch: () => new Map() })] };

            expect(() => assertSchemaMatchesModel(schema, keyValueDatamodel, 'User', { keyResolvers })).not.toThrow();
            expect(() => assertSchemaMatchesModel(schema, keyValueDatamodel, 'User')).toThrow();
        });

        it('should accept the names of the keys the schema declares itself, a derived schema passing them through', () => {
            const keyResolvers = [defineComputedKey({ name: 'fullName', compute: () => null }), defineRemoteKey({ name: 'weather.*', fetch: () => new Map() })];
            const schema = defineSchemaWithModel<any>(keyValueDatamodel, 'User', {
                name: 'user',
                fields: { allowed: ['id', 'fullName', 'weather.*'] },
                keyResolvers,
            });

            expect(schema.keyResolvers).toEqual(keyResolvers);
            expect(() => assertSchemaMatchesModel(schema, keyValueDatamodel, 'User')).not.toThrow();
        });

        it('should accept a served prefix as a whole-prefix read of the fields, never as a filter or a sort key', () => {
            const defaults = defineSchema<any>({
                name: 'user',
                fields: { default: ['id', 'attributes'], allowed: ['id', 'attributes.*'] },
            });
            const allowed = defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id', 'attributes', 'attributes.*'] },
            });

            expect(() => assertSchemaMatchesModel(defaults, keyValueDatamodel, 'User', { keyResolvers: { user: resolvers() } })).not.toThrow();
            expect(() => assertSchemaMatchesModel(allowed, keyValueDatamodel, 'User', { keyResolvers: { user: resolvers() } })).not.toThrow();

            const keyed = defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id', 'attributes.*'] },
                filters: { allowed: ['attributes'] },
                sorts: { allowed: ['attributes'] },
            });

            try {
                assertSchemaMatchesModel(keyed, keyValueDatamodel, 'User', { keyResolvers: { user: resolvers() } });
                expect.unreachable();
            } catch (error: any) {
                expect(error.keys).toEqual(['attributes']);
            }
        });

        it('should report a served name as a sort key and an unserved wildcard', () => {
            const schema = defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id', 'secrets.*'] },
                sorts: { allowed: ['locale'] },
            });

            try {
                assertSchemaMatchesModel(schema, keyValueDatamodel, 'User', { keyResolvers: { user: resolvers() } });
                expect.unreachable();
            } catch (error: any) {
                expect(error.keys).toEqual(['secrets.*', 'locale']);
            }
        });
    });
});

describe('exports (key resolvers)', () => {
    it('should export the factory, not the resolver class or the load plumbing', async () => {
        const module = await import('../../src');

        expect(module).toHaveProperty('keyRelationResolver');
        expect(module).not.toHaveProperty('KeyRelationResolver');
    });
});
