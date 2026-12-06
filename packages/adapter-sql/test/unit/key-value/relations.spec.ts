/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Aggregates,
    ErrorCode,
    Field,
    Fields,
    Groups,
    Query,
    Relation,
    Relations,
    and,
    defineKeyResolvers,
    defineQuery,
    elemMatch,
    eq,
    isBaseError,
    ne,
    not,
} from '@rapiq/core';
import type { KeyTableResolverOptions } from '../../../src';
import { createSchemaRegistry, withKeyResolvers } from './utils';
import {
    Adapter,
    FiltersAdapter,
    FiltersVisitor,
    RelationsAdapter,
    keyTableResolver,
    pg,
} from '../../../src';
import { columnGroup, countAggregate } from '../../data/grouped';

const settings : KeyTableResolverOptions = {
    table: 'user_settings',
    foreignKey: 'user_id',
    keys: ['locale'],
    decode: (row) => row.value,
    encode: (v) => (typeof v === 'string' ? { value: v } : undefined),
};

/**
 * An adapter over user roles serving the tables by the schema of their
 * records (default: `settings` of every user a query reaches).
 */
function createAdapter(tables: Record<string, KeyTableResolverOptions[]> = { user: [settings] }) {
    return new Adapter({
        ...pg,
        rootAlias: 'user_role',
        keyResolvers: defineKeyResolvers(Object.fromEntries(Object.entries(tables)
            .map(([schema, items]) => [schema, items.map((table) => keyTableResolver(table))]))),
        schema: 'user_role',
        registry: createSchemaRegistry(),
    });
}

// the settings of a user role, at the root.
const roleSettings : KeyTableResolverOptions = {
    ...settings,
    table: 'role_settings',
    foreignKey: 'role_id',
};

function expectAdapterError(fn: () => unknown, code: string, feature?: string, path?: string[], parameter = 'filters') {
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

    // a key the request named: traced, so it is answered with a 400.
    if (path) {
        expect((error as { issues?: unknown[] }).issues).toEqual([
            expect.objectContaining({
                code,
                path,
                meta: { parameter },
            }),
        ]);
    }
}

const userExists = 'exists (select 1 from "user_settings" "r4_user_kv1" ' +
    'where "r4_user_kv1"."user_id" = "r4_user"."id" ' +
    'and "r4_user_kv1"."name" = $1 ' +
    'and lower("r4_user_kv1"."value") = lower($2))';

describe('src/adapter/key-value (filters on joined relations)', () => {
    it('correlates a served filter on the relation alias and joins the relation', () => {
        const output = createAdapter().execute(defineQuery({ filters: eq('user.locale', 'de') }));

        expect(output.where).toEqual(userExists);
        expect(output.params).toEqual(['locale', 'de']);
        expect(output.relations).toEqual(['user']);
    });

    it('renders the negation as the exact complement', () => {
        const output = createAdapter().execute(defineQuery({ filters: ne('user.locale', 'de') }));

        expect(output.where).toEqual(`not ${userExists}`);

        const negated = createAdapter().execute(defineQuery({ filters: not(eq('user.locale', 'de')) }));

        expect(negated.where).toEqual(`not ${userExists}`);
    });

    it('renders a null check as the absence of a non-null row', () => {
        const output = createAdapter().execute(defineQuery({ filters: eq('user.locale', null) }));

        expect(output.where).toEqual(
            'not exists (select 1 from "user_settings" "r4_user_kv1" ' +
            'where "r4_user_kv1"."user_id" = "r4_user"."id" ' +
            'and "r4_user_kv1"."name" = $1 ' +
            'and "r4_user_kv1"."value" is not null)',
        );
    });

    it('keeps the case policy and the table condition of the root', () => {
        const output = createAdapter({ user: [{ ...settings, condition: eq('kind', 'ui') }] })
            .execute(defineQuery({ filters: eq('user.locale', 'de') }), { caseSensitive: true });

        expect(output.where).toEqual(
            'exists (select 1 from "user_settings" "r4_user_kv1" ' +
            'where "r4_user_kv1"."user_id" = "r4_user"."id" ' +
            'and "r4_user_kv1"."kind" = $1 ' +
            'and "r4_user_kv1"."name" = $2 ' +
            'and "r4_user_kv1"."value" = $3)',
        );
        expect(output.params).toEqual(['ui', 'locale', 'de']);
    });

    it('correlates on the alias of a relation two levels deep', () => {
        const output = createAdapter()
            .execute(defineQuery({ filters: eq('session.user.locale', 'de') }));

        expect(output.where).toEqual(
            'exists (select 1 from "user_settings" "r7_session_4_user_kv1" ' +
            'where "r7_session_4_user_kv1"."user_id" = "r7_session_4_user"."id" ' +
            'and "r7_session_4_user_kv1"."name" = $1 ' +
            'and lower("r7_session_4_user_kv1"."value") = lower($2))',
        );
        expect(output.relations).toEqual(['session', 'session.user']);
    });

    it('serves the records of its schema at every relation path they sit at', () => {
        const output = createAdapter().execute(defineQuery({ filters: and(eq('user.locale', 'en'), eq('session.user.locale', 'de')) }));

        expect(output.where).toContain('"r4_user_kv1"."user_id" = "r4_user"."id"');
        expect(output.where).toContain('"r7_session_4_user_kv2"."user_id" = "r7_session_4_user"."id"');
        // the root records are of another schema: a column there.
        expect(createAdapter().execute(defineQuery({ filters: eq('locale', 'de') })).where).toEqual('lower("user_role"."locale") = lower($1)');
    });

    it('correlates on a to-many relation alias', () => {
        const output = createAdapter()
            .execute(defineQuery({ filters: eq('users.locale', 'de') }));

        expect(output.where).toContain('"r5_users_kv1"."user_id" = "r5_users"."id"');
        expect(output.relations).toEqual(['users']);
    });

    it('resolves the reference for the relation', () => {
        const calls : [string, string | undefined][] = [];

        class Filters extends FiltersAdapter {
            override resolveFieldName(name: string, relationPath?: string) : string {
                calls.push([name, relationPath]);

                return name === 'uid' ? 'u_id' : name;
            }
        }

        const relations = new RelationsAdapter();
        const filters = withKeyResolvers(new Filters(relations, {
            ...pg,
            rootAlias: 'user_role',
        }), { user: [keyTableResolver({ ...settings, reference: 'uid' })] });

        new FiltersVisitor(filters).visitFilters(eq('user.locale', 'de'));

        expect(filters.getQuery()).toContain('"r4_user_kv1"."user_id" = "r4_user"."u_id"');
        expect(calls).toContainEqual(['uid', 'user']);
        expect(relations.getPaths()).toEqual(['user']);
    });

    it('serves a root name and the name of a joined relation side by side', () => {
        const output = createAdapter({ user_role: [roleSettings], user: [settings] })
            .execute(defineQuery({ filters: and(eq('locale', 'en'), eq('user.locale', 'de')) }));

        expect(output.where).toEqual(
            '(exists (select 1 from "role_settings" "user_role_kv1" ' +
            'where "user_role_kv1"."role_id" = "user_role"."id" ' +
            'and "user_role_kv1"."name" = $1 ' +
            'and lower("user_role_kv1"."value") = lower($2)) and ' +
            'exists (select 1 from "user_settings" "r4_user_kv2" ' +
            'where "r4_user_kv2"."user_id" = "r4_user"."id" ' +
            'and "r4_user_kv2"."name" = $3 ' +
            'and lower("r4_user_kv2"."value") = lower($4)))',
        );
    });

    it('treats a key of a relation without a table as a column', () => {
        const output = createAdapter().execute(defineQuery({ filters: eq('role.locale', 'de') }));

        expect(output.where).toEqual('lower("r4_role"."locale") = lower($1)');
    });

    it('refuses a sort on a nested served name', () => {
        expectAdapterError(
            () => createAdapter().execute(defineQuery({ sorts: ['user.locale'] })),
            ErrorCode.FEATURE_UNSUPPORTED,
            'sorts:key-resolver',
        );
    });

    it('refuses a sort on a served name handed to the sorts adapter', () => {
        const adapter = createAdapter();

        // the sub-adapter reads keys through the resolvers of the last read.
        adapter.execute(new Query());

        expectAdapterError(() => adapter.sorts.add('user.locale', 'ASC'), ErrorCode.FEATURE_UNSUPPORTED, 'sorts:key-resolver');
    });

    it('refuses a group on a nested served name', () => {
        expectAdapterError(
            () => createAdapter().executeGrouped(new Query({ groups: new Groups([columnGroup('user.locale')]) })),
            ErrorCode.FEATURE_UNSUPPORTED,
            'groups:key-resolver',
        );
    });

    it('refuses an aggregate on a nested served name', () => {
        const query = new Query({
            groups: new Groups([columnGroup('name')]),
            aggregates: new Aggregates([countAggregate('user.locale')]),
        });

        expectAdapterError(
            () => createAdapter().executeGrouped(query),
            ErrorCode.FEATURE_UNSUPPORTED,
            'aggregates:key-resolver',
        );
    });

    it('refuses a field condition reading a nested served name', () => {
        const query = new Query({ fields: new Fields([new Field('name', undefined, eq('user.locale', 'de'))]) });

        expectAdapterError(
            () => createAdapter().execute(query),
            ErrorCode.FEATURE_UNSUPPORTED,
            'fields:condition-key-resolver',
        );
    });

    it('refuses a served name inside an elemMatch interior, traced at the key', () => {
        expectAdapterError(
            () => createAdapter()
                .execute(defineQuery({ filters: elemMatch('users', eq('locale', 'de')) })),
            ErrorCode.FEATURE_UNSUPPORTED,
            'filters:key-resolver-elem-match',
            ['users', 'locale'],
        );
    });

    it('keeps a root name inside an elemMatch interior a column of the element', () => {
        const output = createAdapter({ user_role: [roleSettings] })
            .execute(defineQuery({ filters: elemMatch('items', eq('locale', 'de')) }));

        expect(output.where).toEqual('lower("r5_items"."locale") = lower($1)');
    });
});

function fieldsQuery(relations: string[], fields: [string, string?][] = [], filters?: Query['filters']) : Query {
    return new Query({
        relations: new Relations(relations.map((name) => new Relation(name))),
        fields: new Fields(fields.map(([name, operator]) => new Field(name, operator))),
        filters,
    });
}

describe('src/adapter/key-value (loads of joined relations)', () => {
    it('loads every served name of an included relation without a fieldset', () => {
        const output = createAdapter().execute(fieldsQuery(['user']));

        expect(output.columns).toEqual([]);
        expect(output.loads).toHaveLength(1);

        const [load] = output.loads!;

        expect(load!.path).toEqual('user');
        expect(load!.names).toEqual(['locale']);

        const records : Record<string, any>[] = [
            { id: 1, user: { id: 7, name: 'a' } },
            { id: 2, user: null },
        ];

        expect(load!.referenceIds(records)).toEqual([7]);
        expect(load!.build!(load!.referenceIds(records))).toEqual({
            sql: 'select * from "user_settings" where "user_id" in ($1) and "name" in ($2)',
            params: [7, 'locale'],
        });

        load!.merge(records, [{
            user_id: 7,
            name: 'locale',
            value: 'de',
        }]);

        expect(records).toEqual([
            {
                id: 1,
                user: {
                    id: 7,
                    name: 'a',
                    locale: 'de',
                },
            },
            { id: 2, user: null },
        ]);
    });

    it('appends the reference of a narrowed relation and strips it after the merge', () => {
        const output = createAdapter().execute(fieldsQuery(['user'], [['user.locale']]));

        expect(output.columns).toEqual(['"r4_user"."id"']);
        expect(output.relations).toEqual(['user']);

        const [load] = output.loads!;

        expect(load!.path).toEqual('user');
        expect(load!.names).toEqual(['locale']);

        const records : Record<string, any>[] = [{ user: { id: 7 } }, { user: { id: 8 } }];

        expect(load!.referenceIds(records)).toEqual([7, 8]);

        load!.merge(records, [{
            user_id: 7,
            name: 'locale',
            value: 'de',
        }]);

        expect(records).toEqual([{ user: { locale: 'de' } }, { user: { locale: null } }]);
    });

    it('joins the relation whose reference a load appends without an include', () => {
        const output = createAdapter().execute(defineQuery({ fields: ['id', 'user.locale'] }));

        expect(output.columns).toEqual(['"user_role"."id"', '"r4_user"."id"']);
        expect(output.relations).toEqual(['user']);
        expect(output.loads!.map((load) => [load.path, load.names])).toEqual([['user', ['locale']]]);
    });

    it('keeps a selected reference of a narrowed relation', () => {
        const output = createAdapter().execute(fieldsQuery(['user'], [['user.name'], ['user.locale']]));

        expect(output.columns).toEqual(['"r4_user"."name"', '"r4_user"."id"']);

        const kept = createAdapter().execute(fieldsQuery(['user'], [['user.id'], ['user.locale']]));

        expect(kept.columns).toEqual(['"r4_user"."id"']);

        const records : Record<string, any>[] = [{ user: { id: 7 } }];

        kept.loads![0]!.merge(records, [{
            user_id: 7,
            name: 'locale',
            value: 'de',
        }]);

        expect(records).toEqual([{ user: { id: 7, locale: 'de' } }]);
    });

    it('keeps an appended reference on a record another path selecting it reaches', () => {
        // `shared` is the user (whose selection appended `id` for the
        // load) and the actor (whose selection picked `id`) of a record.
        const output = createAdapter().execute(fieldsQuery(['user', 'actor'], [['user.locale'], ['actor.id']]));
        const shared : Record<string, any> = { id: 7 };
        const records : Record<string, any>[] = [{ user: shared, actor: shared }];

        output.loads![0]!.merge(records, [{
            user_id: 7,
            name: 'locale',
            value: 'de',
        }]);

        expect(shared).toEqual({ id: 7, locale: 'de' });
    });

    it('strips an appended reference from a record no path selecting it reaches', () => {
        const output = createAdapter().execute(fieldsQuery(['user', 'actor'], [['user.locale'], ['actor.name']]));
        const shared : Record<string, any> = { id: 7, name: 'a' };
        const records : Record<string, any>[] = [{ user: shared, actor: shared }];

        output.loads![0]!.merge(records, [{
            user_id: 7,
            name: 'locale',
            value: 'de',
        }]);

        expect(shared).toEqual({ name: 'a', locale: 'de' });
    });

    it('loads no served name of an included relation narrowed to columns', () => {
        const output = createAdapter().execute(fieldsQuery(['user'], [['user.name']]));

        expect(output.columns).toEqual(['"r4_user"."name"']);
        expect(output.loads).toEqual([]);
    });

    it('loads only the requested served name next to a column of an included relation', () => {
        const output = createAdapter({ user: [{ ...settings, keys: ['locale', 'theme'] }] })
            .execute(fieldsQuery(['user'], [['user.name'], ['user.locale']]));

        expect(output.loads).toHaveLength(1);
        expect(output.loads![0]!.names).toEqual(['locale']);
    });

    it('subtracts an excluded name of an included relation', () => {
        const output = createAdapter({ user: [{ ...settings, keys: ['locale', 'theme'] }] })
            .execute(fieldsQuery(['user'], [['user.theme', '-']]));

        expect(output.columns).toEqual([]);
        expect(output.loads![0]!.names).toEqual(['locale']);
    });

    it('mounts on every element of a to-many relation', () => {
        const output = createAdapter().execute(fieldsQuery(['users']));
        const [load] = output.loads!;
        const records : Record<string, any>[] = [
            { id: 1, users: [{ id: 7 }, { id: 8 }] },
            { id: 2, users: [{ id: 8 }] },
            { id: 3, users: [] },
        ];

        expect(load!.path).toEqual('users');
        expect(load!.referenceIds(records)).toEqual([7, 8]);

        load!.merge(records, [
            {
                user_id: 7,
                name: 'locale',
                value: 'de',
            },
            {
                user_id: 8,
                name: 'locale',
                value: 'en',
            },
        ]);

        expect(records).toEqual([
            { id: 1, users: [{ id: 7, locale: 'de' }, { id: 8, locale: 'en' }] },
            { id: 2, users: [{ id: 8, locale: 'en' }] },
            { id: 3, users: [] },
        ]);
    });

    it('mounts on a relation two levels deep', () => {
        const output = createAdapter()
            .execute(fieldsQuery(['session.user'], [['session.user.locale']]));

        expect(output.columns).toEqual(['"r7_session_4_user"."id"']);

        const [load] = output.loads!;
        const records : Record<string, any>[] = [{ session: { user: { id: 7 } } }, { session: null }];

        expect(load!.referenceIds(records)).toEqual([7]);

        load!.merge(records, [{
            user_id: 7,
            name: 'locale',
            value: 'de',
        }]);

        expect(records).toEqual([{ session: { user: { locale: 'de' } } }, { session: null }]);
    });

    it('loads nothing for a relation joined only by a filter', () => {
        const output = createAdapter().execute(fieldsQuery([], [], and(eq('user.locale', 'de'))));

        expect(output.columns).toEqual([]);
        expect(output.loads).toEqual([]);
    });

    it('loads nothing for a relation that is not included', () => {
        const output = createAdapter().execute(fieldsQuery(['role']));

        expect(output.loads).toEqual([]);
    });

    it('refuses an include of a served name below a relation, traced at the key', () => {
        // a key is no relation, below a relation as at the root.
        expectAdapterError(
            () => createAdapter().execute(fieldsQuery(['user.locale'])),
            ErrorCode.FEATURE_UNSUPPORTED,
            'relations:key-resolver',
            ['user', 'locale'],
            'relations',
        );

        const attributes : KeyTableResolverOptions = {
            ...settings,
            keys: undefined,
            prefix: 'attributes',
        };

        expectAdapterError(
            () => createAdapter({ user: [attributes] }).execute(fieldsQuery(['user.attributes'])),
            ErrorCode.FEATURE_UNSUPPORTED,
            'relations:key-resolver',
            ['user', 'attributes'],
            'relations',
        );
    });

    it('serves a root name and the name of a joined relation side by side', () => {
        const output = createAdapter({ user_role: [roleSettings], user: [settings] })
            .execute(fieldsQuery(['user'], [['locale'], ['user.locale']]));

        expect(output.columns).toEqual(['"r4_user"."id"', '"user_role"."id"']);
        expect(output.loads!.map((load) => [load.path, load.names])).toEqual([
            ['', ['locale']],
            ['user', ['locale']],
        ]);

        const records : Record<string, any>[] = [{ id: 1, user: { id: 7 } }];
        const [rootLoad, userLoad] = output.loads!;

        expect(rootLoad!.referenceIds(records)).toEqual([1]);
        expect(userLoad!.referenceIds(records)).toEqual([7]);

        rootLoad!.merge(records, [{
            role_id: 1,
            name: 'locale',
            value: 'en',
        }]);

        // every merge drops the references; the next load still reads them.
        expect(records).toEqual([{ locale: 'en', user: {} }]);
        expect(userLoad!.referenceIds(records)).toEqual([7]);

        userLoad!.merge(records, [{
            user_id: 7,
            name: 'locale',
            value: 'de',
        }]);

        expect(records).toEqual([{ locale: 'en', user: { locale: 'de' } }]);
    });
});
