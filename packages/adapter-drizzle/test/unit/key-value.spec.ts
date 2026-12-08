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
import type { IMetadata, KeyRelationResolverOptions } from '../../src';
import {
    DrizzleAdapter,
    assertSchemaMatchesTable,
    defineMetadata,
    keyRelationResolver,
} from '../../src';
import { defineDatamodelSchemas, keyValueDatamodel } from '../data/key-value';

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

const resolvers = (...items: KeyRelationResolverOptions[]) => (items.length > 0 ? items : [settings, attributes])
    .map((item) => keyRelationResolver(item));

// the side table's row filter for `settings`.
const kind = { kind: { eq: 'setting' } };

/**
 * The schemas of the tables, the relations mapped to the schemas of
 * their targets.
 */
const registry = defineDatamodelSchemas(keyValueDatamodel);

/**
 * An adapter of `table` serving `keyResolvers` on every user a query
 * reaches.
 */
function createAdapter(table: string, keyResolvers = resolvers()) {
    return new DrizzleAdapter({
        provider: 'pg',
        metadata: defineMetadata(keyValueDatamodel, table),
        keyResolvers: { users: keyResolvers },
        schema: table,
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

function expectCode(fn: () => unknown, code: string, feature?: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { code?: string }).code).toEqual(code);

    if (feature) {
        expect((error as { feature?: string }).feature).toEqual(feature);
    }
}

function expectFeature(fn: () => unknown, feature: string) {
    expectCode(fn, ErrorCode.FEATURE_UNSUPPORTED, feature);
}

const row = (name: string, value: ObjectLiteral) => ({ AND: [kind, { name: { eq: name } }, { value }] });

describe('src/key-value (keyRelationResolver)', () => {
    describe('filters', () => {
        it('should render a served name of a to-one relation as a relation filter', () => {
            const { config } = createAdapter('items').execute(buildQuery({ filters: eq('user.locale', 'de') }));

            expect(config).toEqual({ where: { user: { settings: row('locale', { ilike: 'de' }) } } });
        });

        it('should negate null-inclusively, a missing relation included', () => {
            const { config } = createAdapter('items').execute(buildQuery({ filters: not(eq('user.locale', 'de')) }));

            expect(config.where).toEqual({
                OR: [
                    { user: { NOT: { settings: row('locale', { ilike: 'de' }) } } },
                    { NOT: { user: true } },
                ],
            });
        });

        it('should check null on the stored value', () => {
            const present = row('theme', { isNotNull: true });

            expect(createAdapter('users').execute(buildQuery({ fields: ['id'], filters: eq('theme', null) })).config.where)
                .toEqual({ NOT: { settings: present } });
            expect(createAdapter('users').execute(buildQuery({ fields: ['id'], filters: not(eq('theme', null)) })).config.where)
                .toEqual({ settings: present });
        });

        it('should treat a null member of in as a missing value', () => {
            const { config } = createAdapter('users').execute(buildQuery({ fields: ['id'], filters: inArray('locale', ['de', null]) }));

            expect(config.where).toEqual({
                OR: [
                    { settings: row('locale', { ilike: 'de' }) },
                    { NOT: { settings: row('locale', { isNotNull: true }) } },
                ],
            });
        });

        it('should keep a case-sensitive key exact and escape a folded operand', () => {
            const adapter = new DrizzleAdapter({
                provider: 'pg',
                metadata: defineMetadata(keyValueDatamodel, 'users'),
                keyResolvers: { users: resolvers() },
                schema: 'users',
                caseSensitive: ['locale'],
            });

            expect(adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', 'de') })).config.where)
                .toEqual({ settings: row('locale', { eq: 'de' }) });
            expect(createAdapter('users').execute(buildQuery({ fields: ['id'], filters: eq('theme', '50%') })).config.where)
                .toEqual({ settings: row('theme', { ilike: '50\\%' }) });
        });

        it('should compare the filter field exactly, the null check reading the value field', () => {
            const hashed = resolvers({
                ...settings,
                filterField: 'hash',
                encode: (operand) => ({ value: `h:${String(operand).toLowerCase()}`, fold: false }),
            });

            expect(createAdapter('users', hashed).execute(buildQuery({ fields: ['id'], filters: inArray('locale', ['DE', null]) })).config.where)
                .toEqual({
                    OR: [
                        { settings: { AND: [kind, { name: { eq: 'locale' } }, { hash: { eq: 'h:de' } }, { value: { isNotNull: true } }] } },
                        { NOT: { settings: row('locale', { isNotNull: true }) } },
                    ],
                });
        });

        it('should not fold where the dialect has no ilike', () => {
            const adapter = new DrizzleAdapter({
                provider: 'sqlite',
                metadata: defineMetadata(keyValueDatamodel, 'users'),
                keyResolvers: { users: resolvers() },
                schema: 'users',
            });

            expect(adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', 'de') })).config.where)
                .toEqual({ settings: row('locale', { eq: 'de' }) });
        });

        it('should bind any element of a to-many relation', () => {
            const { config } = createAdapter('realms').execute(buildQuery({ filters: eq('users.locale', 'de') }));

            expect(config.where).toEqual({ users: { settings: row('locale', { ilike: 'de' }) } });
        });

        it('should bind a served name and a column to one element', () => {
            const { config } = createAdapter('realms').execute(buildQuery({ filters: and(eq('users.locale', 'de'), eq('users.id', 1)) }));

            expect(config.where).toEqual({ users: { AND: [{ settings: row('locale', { ilike: 'de' }) }, { id: { eq: 1 } }] } });
        });

        it('should render a key of a wildcard prefix, dots kept', () => {
            const { config } = createAdapter('users').execute(buildQuery({ fields: ['id'], filters: eq('attributes.app.theme', 'dark') }));

            expect(config.where).toEqual({ attributeRows: { AND: [{ name: { eq: 'app.theme' } }, { value: { ilike: 'dark' } }] } });
        });

        it('should refuse an operand the resolver does not encode', () => {
            expectCode(() => createAdapter('items').execute(buildQuery({ filters: eq('user.locale', 5) })), ErrorCode.KEY_VALUE_INVALID);
        });

        it('should read an operand of a date value column as an instant, refusing a malformed one', () => {
            const settingRows = keyValueDatamodel.user_settings!;
            const adapter = new DrizzleAdapter({
                provider: 'pg',
                metadata: defineMetadata({
                    ...keyValueDatamodel,
                    user_settings: {
                        ...settingRows,
                        columns: { ...settingRows.columns, value: { dataType: 'date', nullable: true } },
                    },
                }, 'users'),
                keyResolvers: { users: resolvers() },
                schema: 'users',
            });

            expectCode(() => adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', 'not a date') })), ErrorCode.KEY_VALUE_INVALID);
            expectCode(() => adapter.execute(buildQuery({ fields: ['id'], filters: inArray('locale', ['2024-01-02', 'nope']) })), ErrorCode.KEY_VALUE_INVALID);

            const { config } = adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', '2024-01-02T00:00:00.000Z') }));

            expect(config.where).toEqual({ settings: row('locale', { eq: new Date('2024-01-02T00:00:00.000Z') }) });
        });

        it('should refuse an operator without a key-value form', () => {
            for (const condition of [gt('user.locale', 'a'), contains('user.locale', 'd')]) {
                expectCode(() => createAdapter('items').execute(buildQuery({ filters: condition })), ErrorCode.OPERATOR_UNSUPPORTED);
            }
        });

        it('should refuse a served name inside an elemMatch interior', () => {
            expectFeature(
                () => createAdapter('realms').execute(buildQuery({ filters: elemMatch('users', eq('locale', 'de')) })),
                'filters:key-resolver-elem-match',
            );
        });

        it('should refuse an elemMatch over a prefix, no list of elements', () => {
            expectCode(
                () => createAdapter('users').execute(buildQuery({ filters: elemMatch('attributes', eq('name', 'x')) })),
                ErrorCode.OPERATOR_UNSUPPORTED,
            );
        });

        it('should refuse a filter on the prefix itself', () => {
            expectFeature(
                () => createAdapter('users').execute(buildQuery({ filters: eq('attributes', 'x') })),
                'filters:key-resolver-prefix',
            );
        });
    });

    describe('fields', () => {
        it('should load every served name of an included relation, leaving the where alone', () => {
            const { config, pagination } = createAdapter('items').execute(new Query({
                relations: new Relations([new Relation('user')]),
                pagination: new Pagination(2, 1),
            }));

            expect(config).toEqual({
                with: { user: { with: { settings: { where: { AND: [kind, { name: { in: ['locale', 'theme'] } }] } } } } },
                limit: 2,
                offset: 1,
            });
            expect(pagination).toEqual({ limit: 2, offset: 1 });
        });

        it('should narrow a relation to the requested served names', () => {
            const { config } = createAdapter('items').execute(buildQuery({ relations: ['user'], fields: ['title', 'user.locale'] }));

            expect(config).toEqual({
                columns: { title: true },
                with: { user: { columns: {}, with: { settings: { where: { AND: [kind, { name: { in: ['locale'] } }] } } } } },
            });
        });

        it('should keep the load of a relation the fieldset picks whole', () => {
            const cases : [string[], string[], ObjectLiteral][] = [
                [['user'], ['locale', 'theme'], { locale: 'de', theme: null }],
                [['user', 'user.locale'], ['locale'], { locale: 'de' }],
            ];

            for (const [fields, names, mounted] of cases) {
                const { config, hydrate } = createAdapter('items').execute(buildQuery({ relations: ['user'], fields }));

                expect(config.with).toEqual({ user: { with: { settings: { where: { AND: [kind, { name: { in: names } }] } } } } });

                const records : ObjectLiteral[] = [{ user: { id: 7, settings: [{ name: 'locale', value: 'de' }] } }];

                hydrate(records);

                expect(records).toEqual([{ user: { id: 7, ...mounted } }]);
            }
        });

        it('should load a requested served name of a relation without an include', () => {
            const { config } = createAdapter('items').execute(buildQuery({ fields: ['title', 'user.theme'] }));

            expect(config).toEqual({
                columns: { title: true },
                with: { user: { columns: {}, with: { settings: { where: { AND: [kind, { name: { in: ['theme'] } }] } } } } },
            });
        });

        it('should load no served name of a relation narrowed to columns', () => {
            const { config } = createAdapter('items').execute(buildQuery({ relations: ['user'], fields: ['title', 'user.email'] }));

            expect(config).toEqual({ columns: { title: true }, with: { user: { columns: { email: true } } } });
        });

        it('should subtract an excluded served name', () => {
            const { config } = createAdapter('items').execute(buildQuery({
                relations: ['user'],
                fields: [new Field('user.theme', FieldOperator.EXCLUDE)],
            }));

            expect(config.with).toEqual({ user: { with: { settings: { where: { AND: [kind, { name: { in: ['locale'] } }] } } } } });
        });

        it('should load nothing for a relation joined by a filter only', () => {
            const { config } = createAdapter('items').execute(buildQuery({ fields: ['title'], filters: eq('user.locale', 'de') }));

            expect(config.columns).toEqual({ title: true });
            expect(config.with).toBeUndefined();
        });

        it('should load every root name without a fieldset and none for column picks only', () => {
            expect(createAdapter('users').execute(buildQuery({})).config)
                .toEqual({ with: { settings: { where: { AND: [kind, { name: { in: ['locale', 'theme'] } }] } } } });
            expect(createAdapter('users').execute(buildQuery({ fields: ['id'] })).config).toEqual({ columns: { id: true } });
        });

        it('should load the keys of one schema at two paths', () => {
            const { config } = createAdapter('users').execute(buildQuery({
                relations: ['realm', 'realm.users'],
                fields: ['id', 'locale', 'realm.users.theme'],
            }));

            expect(config).toEqual({
                columns: { id: true },
                with: {
                    settings: { where: { AND: [kind, { name: { in: ['locale'] } }] } },
                    realm: { with: { users: { columns: {}, with: { settings: { where: { AND: [kind, { name: { in: ['theme'] } }] } } } } } },
                },
            });
        });

        it('should read a whole prefix, a named key and an exclusion from the rows', () => {
            const whole = createAdapter('users').execute(buildQuery({ fields: ['id', 'attributes'] }));

            expect(whole.config).toEqual({ columns: { id: true }, with: { attributeRows: true } });

            const named = createAdapter('users').execute(buildQuery({ fields: ['id', 'attributes.app.theme'] }));

            expect(named.config).toEqual({ columns: { id: true }, with: { attributeRows: { where: { name: { in: ['app.theme'] } } } } });

            // an exclusion never narrows the load: `notIn` under a
            // case-insensitive collation would drop `DEPARTMENT` too.
            const excluded = createAdapter('users').execute(buildQuery({ fields: ['id', 'attributes', new Field('attributes.department', FieldOperator.EXCLUDE)] }));

            expect(excluded.config).toEqual({ columns: { id: true }, with: { attributeRows: true } });

            const records : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'department', value: 'sales' }, { name: 'DEPARTMENT', value: 'ops' }] }];

            excluded.hydrate(records);

            expect(records).toEqual([{ id: 1, attributes: { DEPARTMENT: 'ops' } }]);
        });

        it('should project the operands of a field condition on a key from the record it belongs to', () => {
            const root = createAdapter('users').execute(buildQuery({ fields: ['id', new Field('attributes.app.theme', undefined, eq('email', 'x'))] }));

            expect(root.config).toEqual({
                columns: { id: true, email: true },
                with: { attributeRows: { where: { name: { in: ['app.theme'] } } } },
            });

            const nested = createAdapter('items').execute(buildQuery({ fields: ['id', new Field('user.attributes.app.theme', undefined, eq('email', 'x'))] }));

            expect(nested.config).toEqual({
                columns: { id: true },
                with: { user: { columns: { email: true }, with: { attributeRows: { where: { name: { in: ['app.theme'] } } } } } },
            });
        });

        it('should never narrow the load of a whole-prefix read by its name suffix condition', () => {
            const { config } = createAdapter('users').execute(buildQuery({ fields: ['id', new Field('attributes', undefined, undefined, not(eq(ITSELF, 'salary')))] }));

            // the post-fetch pass hides the keys: a negation under a
            // case-insensitive LIKE would drop a case variant.
            expect(config).toEqual({ columns: { id: true }, with: { attributeRows: true } });
        });

        it('should accept a name suffix condition the dialect cannot render: it is never rendered', () => {
            const { config } = createAdapter('users').execute(buildQuery({ fields: ['id', new Field('attributes', undefined, undefined, regex(ITSELF, '^app'))] }));

            expect(config).toEqual({ columns: { id: true }, with: { attributeRows: true } });
        });

        it('should refuse an include of a served prefix: the prefix is no relation', () => {
            expectFeature(() => createAdapter('users').execute(buildQuery({ relations: ['attributes'], fields: ['id'] })), 'relations:key-resolver');
            expectFeature(() => createAdapter('users').execute(buildQuery({ relations: ['attributes.department'] })), 'relations:key-resolver');
        });

        it('should refuse a query selecting the relation of rows itself', () => {
            const plain = resolvers({ ...settings, condition: undefined });

            expectFeature(() => createAdapter('users').execute(buildQuery({ relations: ['settings'] })), 'key-value:relation-selected');
            expectFeature(() => createAdapter('users', plain).execute(buildQuery({ relations: ['settings'] })), 'key-value:relation-selected');
            expectFeature(() => createAdapter('users', plain).execute(buildQuery({ fields: ['id', 'locale', 'settings.name'] })), 'key-value:relation-selected');
            expectFeature(() => createAdapter('users', plain).execute(buildQuery({ fields: ['id', 'locale', 'settings.user.id'] })), 'key-value:relation-selected');
        });

        it('should refuse a base loading the relation of rows of a load', () => {
            expectFeature(
                () => createAdapter('users').execute(buildQuery({ fields: ['id', 'locale'] }), { base: { with: { settings: true } } }),
                'key-value:relation-selected',
            );
            expectFeature(
                () => createAdapter('realms').execute(buildQuery({ relations: ['users'] }), { base: { with: { users: { with: { settings: true } } } } }),
                'key-value:relation-selected',
            );
        });

        it('should leave a relation of rows the base loads alone when no load reads it', () => {
            // a read without a fieldset never loads a prefix.
            const { config, hydrate } = createAdapter('users', resolvers(attributes))
                .execute(buildQuery({}), { base: { with: { attributeRows: true } } });

            expect(config).toEqual({ with: { attributeRows: true } });

            const records : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'a', value: 'x' }] }];

            hydrate(records);

            expect(records).toEqual([{ id: 1, attributeRows: [{ name: 'a', value: 'x' }] }]);
        });
    });

    describe('hydrate', () => {
        it('should mount onto each entity of its path and drop the relation of rows', () => {
            const { hydrate } = createAdapter('realms').execute(buildQuery({ relations: ['users'] }));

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
            const { hydrate } = createAdapter('items').execute(buildQuery({ relations: ['user'] }));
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

        it('should mount only the exact requested names of a named read', () => {
            const { hydrate } = createAdapter('users').execute(buildQuery({ fields: ['id', 'attributes.department'] }));
            // a case-insensitive collation answers `in` with a case variant.
            const records : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'DEPARTMENT', value: 'ops' }, { name: 'department', value: 'sales' }] }];

            hydrate(records);

            expect(records).toEqual([{ id: 1, attributes: { department: 'sales' } }]);
        });

        it('should make a repeated hydrate of the same records a no-op', () => {
            const { hydrate } = createAdapter('users').execute(buildQuery({ fields: ['id', 'locale', 'attributes'] }));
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

        it('should mount a prefix as a map, every loaded key kept', () => {
            const { hydrate } = createAdapter('users').execute(buildQuery({ fields: ['id', new Field('attributes', undefined, undefined, startsWith(ITSELF, 'app.'))] }));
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

        it('should be a no-op without key resolvers', () => {
            const adapter = new DrizzleAdapter({ provider: 'pg', metadata: defineMetadata(keyValueDatamodel, 'users') });
            const records : ObjectLiteral[] = [{ id: 1, settings: [] }];

            expect(adapter.execute(buildQuery({})).hydrate(records)).toBeUndefined();
            expect(records).toEqual([{ id: 1, settings: [] }]);
        });
    });

    describe('refusals', () => {
        it('should refuse a sort on a served name', () => {
            expectFeature(() => createAdapter('users').execute(buildQuery({ sorts: ['locale'] })), 'sorts:key-resolver');
        });

        it('should refuse a field condition reading a served name', () => {
            expectFeature(() => createAdapter('items').execute(buildQuery({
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

            expectFeature(() => createAdapter('users').execute(buildQuery({ fields: ['id', 'locale', blocked] })), 'key-value:relation-selected');
            expectFeature(() => createAdapter('items').execute(buildQuery({
                relations: ['user'],
                fields: ['id', 'user.locale', new Field('user.email', undefined, elemMatch('settings', eq('value', 'blocked')))],
            })), 'key-value:relation-selected');

            // without a load of the relation the condition reads every row.
            const { config, hydrate } = createAdapter('users').execute(buildQuery({ fields: ['id', blocked] }));

            expect(config).toEqual({ columns: { id: true, email: true }, with: { settings: { columns: { value: true } } } });
            expect(hydrate(records)).toBeUndefined();
            expect(records[0]!.settings).toHaveLength(2);
        });

        it('should refuse a served name the table of its records stores itself when it is read', () => {
            const adapter = createAdapter('items', resolvers({ ...settings, keys: ['email'] }));

            expectFeature(() => adapter.execute(buildQuery({ fields: ['id', 'user.email'] })), 'key-resolver:overlap');
        });

        it('should refuse a served name the table stores itself when its records are read whole', () => {
            const adapter = createAdapter('users', resolvers({ ...settings, keys: ['email', 'theme'] }));

            // the load would overwrite every email with the rows of `email`.
            expectFeature(() => adapter.execute(buildQuery({})), 'key-resolver:overlap');
            expectFeature(() => createAdapter('items', resolvers({ ...settings, keys: ['email'] }))
                .execute(buildQuery({ relations: ['user'] })), 'key-resolver:overlap');
        });

        it('should refuse two resolvers of one schema serving one name', () => {
            expectFeature(() => createAdapter('items', resolvers(
                settings,
                {
                    ...attributes, 
                    prefix: undefined, 
                    keys: ['locale'], 
                },
            )), 'key-value:overlap');
        });

        it('should refuse two resolvers of one schema reading one relation', () => {
            expectFeature(() => createAdapter('items', resolvers(settings, { ...settings, keys: ['other'] })), 'key-value:relation-shared');
        });

        it('should require a metadata naming the table of a relation path and its fields', () => {
            const base = defineMetadata(keyValueDatamodel, 'users');
            const metadata : IMetadata = {
                isRelation: (path) => base.isRelation(path),
                isToMany: (path) => base.isToMany(path),
                isString: (path) => base.isString(path),
                isNullable: (path) => base.isNullable(path),
            };

            expectFeature(() => new DrizzleAdapter({
                provider: 'pg',
                metadata,
                keyResolvers: { users: resolvers(settings) },
            }), 'key-resolver:metadata');
            expectFeature(() => new DrizzleAdapter({
                provider: 'pg',
                metadata: { ...metadata, getTable: (path) => base.getTable(path) },
                keyResolvers: { users: resolvers(settings) },
            }), 'key-resolver:metadata');

            // without key resolvers, neither is needed.
            expect(() => new DrizzleAdapter({ provider: 'pg', metadata })).not.toThrow();
        });
    });

    describe('assertSchemaMatchesTable', () => {
        it('should accept served names and a served wildcard of the table', () => {
            const schema = defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id', 'locale', 'attributes.*'] },
                filters: { allowed: ['locale', 'attributes.*'] },
            });

            expect(() => assertSchemaMatchesTable(schema, keyValueDatamodel, 'users', { keyResolvers: { user: resolvers() } })).not.toThrow();

            // a resolver of another table serves nothing here.
            expect(() => assertSchemaMatchesTable(schema, keyValueDatamodel, 'users', { keyResolvers: { items: resolvers(attributes) } })).toThrow();
        });

        it('should accept the names of the declared keys of the schema', () => {
            const schema = defineSchema<any>({ name: 'user', fields: { allowed: ['id', 'fullName', 'weather.*'] } });
            const keyResolvers = { user: [defineComputedKey({ name: 'fullName', compute: () => null }), defineRemoteKey({ name: 'weather.*', fetch: () => new Map() })] };

            expect(() => assertSchemaMatchesTable(schema, keyValueDatamodel, 'users', { keyResolvers })).not.toThrow();
            expect(() => assertSchemaMatchesTable(schema, keyValueDatamodel, 'users')).toThrow();
        });

        it('should accept the names of the keys the schema declares itself', () => {
            const schema = defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id', 'fullName', 'weather.*'] },
                keyResolvers: [defineComputedKey({ name: 'fullName', compute: () => null }), defineRemoteKey({ name: 'weather.*', fetch: () => new Map() })],
            });

            expect(() => assertSchemaMatchesTable(schema, keyValueDatamodel, 'users')).not.toThrow();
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

            expect(() => assertSchemaMatchesTable(defaults, keyValueDatamodel, 'users', { keyResolvers: { user: resolvers() } })).not.toThrow();
            expect(() => assertSchemaMatchesTable(allowed, keyValueDatamodel, 'users', { keyResolvers: { user: resolvers() } })).not.toThrow();

            const keyed = defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id', 'attributes.*'] },
                filters: { allowed: ['attributes'] },
                sorts: { allowed: ['attributes'] },
            });

            try {
                assertSchemaMatchesTable(keyed, keyValueDatamodel, 'users', { keyResolvers: { user: resolvers() } });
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
                assertSchemaMatchesTable(schema, keyValueDatamodel, 'users', { keyResolvers: { user: resolvers() } });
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
