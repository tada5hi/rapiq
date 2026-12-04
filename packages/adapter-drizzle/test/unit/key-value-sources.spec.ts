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
import type { DrizzleKeyValueSource, IMetadata } from '../../src';
import { DrizzleAdapter, assertSchemaMatchesTable, defineMetadata } from '../../src';
import { keyValueDatamodel } from '../data/key-value';

const encode = (operand: unknown) => (typeof operand === 'string' ? { value: operand } : undefined);

const settings : DrizzleKeyValueSource = {
    table: 'users',
    relation: 'settings',
    condition: eq('kind', 'setting'),
    mount: flatKeyValueMount(['locale', 'theme']),
    decode: (row) => row.value,
    encode,
};

const attributes : DrizzleKeyValueSource = {
    table: 'users',
    relation: 'attributeRows',
    mount: nestedKeyValueMount('attributes'),
    decode: (row) => row.value,
    encode,
};

const sources = [settings, attributes];

// the side table's row filter for `settings`.
const kind = { kind: { eq: 'setting' } };

function createAdapter(table: string, keyValueSources = sources) {
    return new DrizzleAdapter({
        provider: 'pg',
        metadata: defineMetadata(keyValueDatamodel, table),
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

describe('src/key-value (key-value sources)', () => {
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
                keyValueSources: sources,
                caseSensitive: ['locale'],
            });

            expect(adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', 'de') })).config.where)
                .toEqual({ settings: row('locale', { eq: 'de' }) });
            expect(createAdapter('users').execute(buildQuery({ fields: ['id'], filters: eq('theme', '50%') })).config.where)
                .toEqual({ settings: row('theme', { ilike: '50\\%' }) });
        });

        it('should not fold where the dialect has no ilike', () => {
            const adapter = new DrizzleAdapter({
                provider: 'sqlite',
                metadata: defineMetadata(keyValueDatamodel, 'users'),
                keyValueSources: sources,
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

        it('should render a key of a key-value relation, dots kept', () => {
            const { config } = createAdapter('users').execute(buildQuery({ fields: ['id'], filters: eq('attributes.app.theme', 'dark') }));

            expect(config.where).toEqual({ attributeRows: { AND: [{ name: { eq: 'app.theme' } }, { value: { ilike: 'dark' } }] } });
        });

        it('should refuse an operand the source does not encode', () => {
            expectCode(() => createAdapter('items').execute(buildQuery({ filters: eq('user.locale', 5) })), ErrorCode.KEY_VALUE_INVALID);
        });

        it('should refuse an operator without a key-value form', () => {
            for (const condition of [gt('user.locale', 'a'), contains('user.locale', 'd')]) {
                expectCode(() => createAdapter('items').execute(buildQuery({ filters: condition })), ErrorCode.OPERATOR_UNSUPPORTED);
            }
        });

        it('should refuse a served name inside an elemMatch interior', () => {
            expectFeature(
                () => createAdapter('realms').execute(buildQuery({ filters: elemMatch('users', eq('locale', 'de')) })),
                'filters:key-value-elem-match',
            );
        });

        it('should refuse an elemMatch over a key-value relation', () => {
            expectFeature(
                () => createAdapter('users').execute(buildQuery({ filters: elemMatch('attributes', eq('name', 'x')) })),
                'relations:key-value-join',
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

        it('should load the same owner at two paths', () => {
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

        it('should include a key-value relation from its source rows', () => {
            const whole = createAdapter('users').execute(buildQuery({ relations: ['attributes'], fields: ['id'] }));

            expect(whole.config).toEqual({ columns: { id: true }, with: { attributeRows: true } });

            const named = createAdapter('users').execute(buildQuery({ fields: ['id', 'attributes.app.theme'] }));

            expect(named.config).toEqual({ columns: { id: true }, with: { attributeRows: { where: { name: { in: ['app.theme'] } } } } });

            const excluded = createAdapter('users').execute(buildQuery({
                relations: ['attributes'],
                fields: ['id', new Field('attributes.department', FieldOperator.EXCLUDE)],
            }));

            expect(excluded.config).toEqual({ columns: { id: true }, with: { attributeRows: { where: { name: { notIn: ['department'] } } } } });
        });

        it('should refuse a relation below a key-value relation', () => {
            expectFeature(() => createAdapter('users').execute(buildQuery({ relations: ['attributes.x'] })), 'relations:key-value-child');
        });

        it('should refuse a relation requested alongside a source with a row condition', () => {
            expectFeature(
                () => createAdapter('users').execute(buildQuery({ relations: ['settings'] })),
                'key-value:relation-selected',
            );
        });
    });

    describe('hydrate', () => {
        it('should mount onto each scope entity and drop the source relation', () => {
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

        it('should keep a source relation the query requests itself', () => {
            const plain = { ...settings, condition: undefined };
            const adapter = createAdapter('users', [plain]);
            const { config, hydrate } = adapter.execute(buildQuery({ relations: ['settings'], fields: ['id', 'locale', 'settings.name'] }));

            expect(config).toEqual({ columns: { id: true }, with: { settings: { columns: { name: true, value: true } } } });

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
            const { hydrate } = createAdapter('users', [plain]).execute(buildQuery({ relations: ['settings'], fields: ['id', 'locale', 'settings.id'] }));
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
            const { config, hydrate } = createAdapter('users', [plain]).execute(buildQuery({ fields: ['id', 'locale', 'settings.user.id'] }));

            expect(JSON.stringify(config)).toContain('"name":true');
            expect(JSON.stringify(config)).toContain('"value":true');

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
            const { hydrate } = createAdapter('users').execute(buildQuery({ relations: [new Relation('attributes', gate)], fields: ['id'] }));
            const records : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'secret', value: 's' }, { name: 'app.theme', value: 'dark' }] }, { id: 2, attributeRows: [] }];

            expect(hydrate(records)).toBeUndefined();
            expect(records).toEqual([{ id: 1, attributes: { 'app.theme': 'dark' } }, { id: 2, attributes: {} }]);

            const asyncGate : KeyValueGate = async (keys) => keys.filter((key) => key === 'attributes.secret');
            const output = createAdapter('users').execute(buildQuery({ relations: [new Relation('attributes', asyncGate)], fields: ['id'] }));
            const pending : ObjectLiteral[] = [{ id: 1, attributeRows: [{ name: 'secret', value: 's' }, { name: 'app.theme', value: 'dark' }] }];
            const result = output.hydrate(pending);

            expect(result).toBeInstanceOf(Promise);

            await result;

            expect(pending).toEqual([{ id: 1, attributes: { secret: 's' } }]);
        });

        it('should still refuse a key gate no source serves', () => {
            const gate : KeyValueGate = (keys) => keys;

            expectFeature(
                () => createAdapter('users', [settings]).execute(buildQuery({ relations: [new Relation('attributes', gate)] })),
                'relations:key-value-gate',
            );
        });

        it('should be a no-op without sources', () => {
            const adapter = new DrizzleAdapter({ provider: 'pg', metadata: defineMetadata(keyValueDatamodel, 'users') });
            const records : ObjectLiteral[] = [{ id: 1, settings: [] }];

            expect(adapter.execute(buildQuery({})).hydrate(records)).toBeUndefined();
            expect(records).toEqual([{ id: 1, settings: [] }]);
        });
    });

    describe('refusals', () => {
        it('should refuse a sort on a served name', () => {
            expectFeature(() => createAdapter('users').execute(buildQuery({ sorts: ['locale'] })), 'sorts:key-value');
        });

        it('should refuse a field gate reading a served name', () => {
            expectFeature(() => createAdapter('items').execute(buildQuery({
                relations: ['user'],
                fields: [new Field('user.email', undefined, eq('locale', 'de'))],
            })), 'fields:condition-key-value');
        });

        it('should refuse a served name the owner table stores itself', () => {
            expectFeature(() => createAdapter('items', [{ ...settings, mount: flatKeyValueMount(['email']) }]), 'key-value:overlap');
            expectFeature(() => createAdapter('items', [
                settings,
                { ...attributes, mount: flatKeyValueMount(['locale']) },
            ]), 'key-value:overlap');
        });

        it('should refuse two sources of one table reading one relation', () => {
            expectFeature(() => createAdapter('items', [settings, { ...settings, mount: flatKeyValueMount(['other']) }]), 'key-value:relation-shared');
        });

        it('should refuse sources of several owners without getTable', () => {
            const base = defineMetadata(keyValueDatamodel, 'users');
            const metadata : IMetadata = {
                isRelation: (path) => base.isRelation(path),
                isToMany: (path) => base.isToMany(path),
                isString: (path) => base.isString(path),
                isNullable: (path) => base.isNullable(path),
            };

            // the root is unknown: a source of another owner would render
            // its relation on a root lacking it.
            expectFeature(() => new DrizzleAdapter({
                provider: 'pg',
                metadata,
                keyValueSources: [settings, {
                    ...settings, 
                    table: 'items', 
                    mount: flatKeyValueMount(['color']), 
                }],
            }), 'key-value:owner-unresolved');
        });

        it('should serve the root only without getTable', () => {
            const base = defineMetadata(keyValueDatamodel, 'users');
            const metadata : IMetadata = {
                isRelation: (path) => base.isRelation(path),
                isToMany: (path) => base.isToMany(path),
                isString: (path) => base.isString(path),
                isNullable: (path) => base.isNullable(path),
            };
            const adapter = new DrizzleAdapter({
                provider: 'pg',
                metadata,
                keyValueSources: [settings],
            });

            expect(adapter.execute(buildQuery({ fields: ['id'], filters: eq('locale', 'de') })).config.where)
                .toEqual({ settings: row('locale', { ilike: 'de' }) });

            // `realm.users.locale` is no served key here: a column path.
            expect(adapter.execute(buildQuery({ fields: ['id'], filters: eq('realm.users.locale', 'de') })).config.where)
                .toEqual({ realm: { users: { locale: { ilike: 'de' } } } });
        });
    });

    describe('assertSchemaMatchesTable', () => {
        it('should accept served names and a served key-value relation of the table', () => {
            const schema = defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id', 'locale', 'attributes.app.theme'] },
                filters: { allowed: ['locale'] },
                relations: { allowed: ['attributes'], keyValue: ['attributes'] },
            });

            expect(() => assertSchemaMatchesTable(schema, keyValueDatamodel, 'users', { keyValueSources: sources })).not.toThrow();

            // a source of another table serves nothing here.
            expect(() => assertSchemaMatchesTable(schema, keyValueDatamodel, 'users', { keyValueSources: [{ ...attributes, table: 'items' }] })).toThrow();
        });

        it('should report a served name as a sort key', () => {
            const schema = defineSchema<any>({ name: 'user', sorts: { allowed: ['locale'] } });

            try {
                assertSchemaMatchesTable(schema, keyValueDatamodel, 'users', { keyValueSources: sources });
                expect.unreachable();
            } catch (error: any) {
                expect(error.keys).toEqual(['locale']);
            }
        });
    });
});
