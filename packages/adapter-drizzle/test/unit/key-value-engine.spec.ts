/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, KeyValueMount, ObjectLiteral } from '@rapiq/core';
import {
    Field,
    Fields,
    Pagination,
    Query,
    Relation,
    Relations,
    Sort,
    Sorts,
    and,
    eq,
    flatKeyValueMount,
    inArray,
    nestedKeyValueMount,
    not,
} from '@rapiq/core';
import type { MemoryKeyValueSource } from '@rapiq/adapter-memory';
import { applyQuery } from '@rapiq/adapter-memory';
import type { DrizzleKeyValueSource } from '../../src';
import { DrizzleAdapter, defineMetadata } from '../../src';
import { createKeyValueEngine, keyValueDatamodel } from '../data/key-value';

/**
 * Key-value sources executed by a real drizzle engine (in-memory
 * sqlite) and measured against `@rapiq/adapter-memory`, the parity
 * oracle, over the same rows: the same query must select, page and
 * mount the same values.
 */
describe('engine: key-value sources (drizzle vs memory)', () => {
    const realms = [{ id: 1, name: 'master' }, { id: 2, name: 'shire' }];

    // user 2 has no realm: a null to-one.
    const users = [
        {
            id: 1, 
            email: '1@example.com', 
            realm_id: 1, 
        },
        {
            id: 2, 
            email: '2@example.com', 
            realm_id: null, 
        },
        {
            id: 3, 
            email: '3@example.com', 
            realm_id: 2, 
        },
        {
            id: 4, 
            email: '4@example.com', 
            realm_id: 1, 
        },
    ];

    const items = [
        {
            id: 1, 
            title: 'book', 
            user_id: 1, 
        },
        {
            id: 2, 
            title: 'ring', 
            user_id: 1, 
        },
        {
            id: 3, 
            title: 'cloak', 
            user_id: 3, 
        },
        {
            id: 4, 
            title: 'staff', 
            user_id: 4, 
        },
    ];

    const settingRows = [
        {
            id: 1, 
            user_id: 1, 
            kind: 'setting', 
            name: 'locale', 
            value: 'de',
        },
        {
            id: 2, 
            user_id: 1, 
            kind: 'setting', 
            name: 'theme', 
            value: 'dark',
        },
        {
            id: 3, 
            user_id: 2, 
            kind: 'setting', 
            name: 'locale', 
            value: 'en',
        },
        {
            id: 4, 
            user_id: 3, 
            kind: 'setting', 
            name: 'locale', 
            value: 'fr',
        },
        // the source condition excludes this row everywhere.
        {
            id: 5, 
            user_id: 3, 
            kind: 'other', 
            name: 'theme', 
            value: 'light',
        },
        // a stored null reads as null.
        {
            id: 6, 
            user_id: 4, 
            kind: 'setting', 
            name: 'theme', 
            value: null,
        },
    ];

    const attributeRows = [
        {
            id: 1, 
            user_id: 1, 
            name: 'department', 
            value: 'sales',
        },
        {
            id: 2, 
            user_id: 1, 
            name: 'app.theme', 
            value: 'dark',
        },
        {
            id: 3, 
            user_id: 2, 
            name: 'department', 
            value: 'ops',
        },
    ];

    const encode = (operand: unknown) => (typeof operand === 'string' ? { value: operand } : undefined);
    const decode = (row: ObjectLiteral) => row.value;
    const condition = eq('kind', 'setting');
    const settingsMount = flatKeyValueMount(['locale', 'theme']);
    const attributesMount = nestedKeyValueMount('attributes');

    const drizzleSources : DrizzleKeyValueSource[] = [
        {
            table: 'users',
            relation: 'settings',
            condition,
            mount: settingsMount,
            decode,
            encode,
        },
        {
            table: 'users',
            relation: 'attributeRows',
            mount: attributesMount,
            decode,
            encode,
        },
    ];

    const memorySource = (
        rows: ObjectLiteral[],
        mount: KeyValueMount,
        paths?: string[],
        rowCondition?: ICondition,
    ) : MemoryKeyValueSource => ({
        rows,
        foreignKey: 'user_id',
        mount,
        decode,
        encode,
        ...(rowCondition ? { condition: rowCondition } : {}),
        ...(paths ? { paths } : {}),
    });

    // memory lists the paths of a source; drizzle derives them from the datamodel.
    const memorySources = (paths: string[], root: boolean) => [
        memorySource(settingRows, settingsMount, root ? ['', ...paths] : paths, condition),
        ...(root ? [memorySource(attributeRows, attributesMount)] : []),
    ];

    // memory records: every relation a query may reach, nested.
    const memoryUser = (input: typeof users[number], depth = 2) : ObjectLiteral => {
        const realm = realms.find((item) => item.id === input.realm_id);

        return {
            ...input,
            realm: realm ? {
                ...realm,
                users: depth > 1 ?
                    users.filter((other) => other.realm_id === input.realm_id).map((other) => memoryUser(other, 0)) :
                    [],
            } : null,
        };
    };

    const memoryUsers = () => users.map((item) => memoryUser(item));
    const memoryItems = () => items.map((item) => ({
        ...item,
        user: memoryUser(users.find((other) => other.id === item.user_id)!),
    }));

    const engine = createKeyValueEngine({
        realms,
        users,
        items,
        user_settings: settingRows,
        user_attributes: attributeRows,
    });

    const createAdapter = (table: string) => new DrizzleAdapter({
        provider: 'sqlite',
        metadata: defineMetadata(keyValueDatamodel, table),
        keyValueSources: drizzleSources,
    });

    const buildQuery = (input: {
        relations?: string[],
        fields?: string[],
        filters?: ICondition,
        pagination?: Pagination,
    }) => new Query({
        relations: new Relations((input.relations || []).map((name) => new Relation(name))),
        fields: new Fields((input.fields || []).map((name) => new Field(name))),
        sorts: new Sorts([new Sort('id')]),
        ...(input.filters ? { filters: and(input.filters) } : {}),
        ...(input.pagination ? { pagination: input.pagination } : {}),
    });

    const runDrizzle = async (table: 'users' | 'items', query: Query) => {
        const { config, hydrate } = createAdapter(table).execute(query);
        const records = await (engine.query[table].findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

        await hydrate(records);

        return records;
    };

    const runMemoryUsers = (query: Query) => applyQuery(query, memoryUsers(), { keyValueSources: memorySources(['realm.users'], true) }).data;
    const runMemoryItems = (query: Query) => applyQuery(query, memoryItems(), { keyValueSources: memorySources(['user', 'user.realm.users'], false) }).data;

    describe('fields', () => {
        it.each([
            ['root names', { fields: ['id', 'locale', 'theme'] }],
            ['a narrowed root', { fields: ['id', 'theme'] }],
            ['column picks only', { fields: ['id', 'email'] }],
            ['a to-many relation, a null to-one included', { relations: ['realm', 'realm.users'], fields: ['id', 'realm.users.id', 'realm.users.locale'] }],
            ['two paths of one owner', { relations: ['realm', 'realm.users'], fields: ['id', 'locale', 'realm.users.id', 'realm.users.theme'] }],
            ['a key-value relation', { relations: ['attributes'], fields: ['id'] }],
            ['named keys of a key-value relation', { fields: ['id', 'attributes.app.theme'] }],
            ['a page', { fields: ['id', 'locale'], pagination: new Pagination(2, 1) }],
        ])('should mount %s as memory does', async (_name, input) => {
            const query = buildQuery(input);

            expect(await runDrizzle('users', query)).toEqual(runMemoryUsers(query));
        });

        it.each([
            ['a to-one relation', { relations: ['user'], fields: ['id', 'user.id', 'user.locale', 'user.theme'] }],
            ['a served name without an include', { fields: ['id', 'user.locale'] }],
            ['a relation narrowed to columns', { relations: ['user'], fields: ['id', 'user.email'] }],
            ['a relation narrowed to a column and a served name', { relations: ['user'], fields: ['id', 'user.email', 'user.locale'] }],
            ['depth two', { relations: ['user', 'user.realm', 'user.realm.users'], fields: ['id', 'user.realm.users.id', 'user.realm.users.locale'] }],
            ['a relation joined by a filter only', { fields: ['id', 'title'], filters: eq('user.locale', 'de') }],
        ])('should mount %s of an item as memory does', async (_name, input) => {
            const query = buildQuery(input);

            expect(await runDrizzle('items', query)).toEqual(runMemoryItems(query));
        });

        it('should mount every served name of an included relation', async () => {
            const query = buildQuery({ relations: ['user'] });
            const view = (records: ObjectLiteral[]) => records.map((record) => [record.id, record.user.locale, record.user.theme, 'settings' in record.user]);

            expect(view(await runDrizzle('items', query))).toEqual(view(runMemoryItems(query)));
            expect(view(await runDrizzle('items', query))).toEqual([
                [1, 'de', 'dark', false],
                [2, 'de', 'dark', false],
                [3, 'fr', null, false],
                [4, null, null, false],
            ]);
        });
    });

    describe('filters', () => {
        it.each<[string, ICondition]>([
            ['a root name', eq('locale', 'de')],
            ['its negation', not(eq('locale', 'de'))],
            ['a null check', eq('theme', null)],
            ['a not-null check', not(eq('theme', null))],
            ['in with null', inArray('locale', ['en', null])],
            ['nin with null', not(inArray('locale', ['en', null]))],
            ['any element of a to-many relation', eq('realm.users.locale', 'fr')],
            ['the negation across a to-many relation', not(eq('realm.users.locale', 'de'))],
            ['a key of a key-value relation', eq('attributes.department', 'sales')],
            ['a row the source condition excludes', eq('theme', 'light')],
        ])('should select the users of %s as memory does', async (_name, filters) => {
            const query = buildQuery({ fields: ['id'], filters });

            expect(await runDrizzle('users', query)).toEqual(runMemoryUsers(query));
        });

        it('should select the anchored rows', async () => {
            const ids = async (table: 'users' | 'items', filters: ICondition) => (
                await runDrizzle(table, buildQuery({ fields: ['id'], filters }))
            ).map((record) => record.id);

            expect(await ids('users', eq('realm.users.locale', 'fr'))).toEqual([3]);
            // per binding: realm 1 also holds user 4, who has no locale.
            expect(await ids('users', not(eq('realm.users.locale', 'de')))).toEqual([1, 2, 3, 4]);
            expect(await ids('users', eq('theme', null))).toEqual([2, 3, 4]);
            expect(await ids('items', not(eq('user.locale', 'de')))).toEqual([3, 4]);
        });

        it('should compare case-sensitively on sqlite, the documented limitation', async () => {
            const query = buildQuery({ fields: ['id'], filters: eq('locale', 'DE') });

            expect(await runDrizzle('users', query)).toEqual([]);
        });

        it.each<[string, ICondition]>([
            ['a to-one relation', eq('user.locale', 'de')],
            ['its negation', not(eq('user.locale', 'de'))],
            ['depth two', eq('user.realm.users.locale', 'fr')],
            ['the negation at depth two', not(eq('user.realm.users.theme', 'dark'))],
        ])('should select the items of %s as memory does', async (_name, filters) => {
            const query = buildQuery({ fields: ['id'], filters });

            expect(await runDrizzle('items', query)).toEqual(runMemoryItems(query));
        });
    });
});
