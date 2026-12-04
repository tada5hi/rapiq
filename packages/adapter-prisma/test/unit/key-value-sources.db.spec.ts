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
import type { PrismaKeyValueSource } from '../../src';
import { PrismaAdapter, defineMetadata } from '../../src';
import type { TestDatabase } from '../data/client';
import { createDatabase } from '../data/client';
import { keyValueDatamodel } from '../data/datamodel';
import type { User } from '../data/type';

/**
 * Key-value sources executed by a real prisma engine and measured
 * against `@rapiq/adapter-memory`, the parity oracle, over the same
 * rows: the same query must select, page and mount the same values.
 */
describe('key-value sources (prisma vs memory)', () => {
    const realms = [
        {
            id: 1,
            name: 'master',
            description: null,
        },
        {
            id: 2,
            name: 'shire',
            description: 'the shire',
        },
    ];

    const user = (id: number, realm: typeof realms[number] | null) : User => ({
        id,
        first_name: `first-${id}`,
        last_name: `last-${id}`,
        email: `${id}@example.com`,
        age: 20 + id,
        address: null,
        created_at: null,
        realm_id: realm ? realm.id : null,
        realm,
        items: [],
    });

    const users = [user(1, realms[0]!), user(2, null), user(3, realms[1]!), user(4, realms[0]!)];

    // user 1 owns two items, user 3 one; user 2 none.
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

    const prismaSources : PrismaKeyValueSource[] = [
        {
            model: 'User', 
            relation: 'settings', 
            condition, 
            mount: settingsMount, 
            decode, 
            encode,
        },
        {
            model: 'User', 
            relation: 'attributeRows', 
            mount: attributesMount, 
            decode, 
            encode,
        },
    ];

    const memorySource = (rows: ObjectLiteral[], mount: KeyValueMount, paths?: string[], rowCondition?: ICondition) : MemoryKeyValueSource => ({
        rows,
        foreignKey: 'user_id',
        mount,
        decode,
        encode,
        ...(rowCondition ? { condition: rowCondition } : {}),
        ...(paths ? { paths } : {}),
    });

    // memory lists the paths of a source; prisma derives them from the datamodel.
    const memorySources = (paths: string[], root: boolean) => [
        memorySource(settingRows, settingsMount, root ? ['', ...paths] : paths, condition),
        ...(root ? [memorySource(attributeRows, attributesMount)] : []),
    ];

    // memory records: every relation a query may reach, nested.
    const memoryUser = (input: User, depth = 2) : ObjectLiteral => ({
        id: input.id,
        first_name: input.first_name,
        last_name: input.last_name,
        email: input.email,
        age: input.age,
        address: input.address,
        created_at: input.created_at,
        realm_id: input.realm_id,
        realm: input.realm ? {
            ...input.realm,
            users: depth > 1 ?
                users.filter((other) => other.realm_id === input.realm_id).map((other) => memoryUser(other, 0)) :
                [],
        } : null,
    });

    const memoryUsers = () => users.map((item) => memoryUser(item));
    const memoryItems = () => items.map((item) => ({
        ...item,
        user: memoryUser(users.find((other) => other.id === item.user_id)!),
    }));

    let database : TestDatabase;

    beforeAll(async () => {
        database = await createDatabase(users);

        for (const item of items) {
            await database.client.item.create({ data: item });
        }

        await database.client.userSetting.createMany({ data: settingRows });
        await database.client.userAttribute.createMany({ data: attributeRows });
    }, 120_000);

    afterAll(async () => {
        await database.destroy();
    });

    const createAdapter = (model: string) => new PrismaAdapter({
        provider: database.provider,
        metadata: defineMetadata(keyValueDatamodel, model),
        keyValueSources: prismaSources,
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

    const runPrisma = async (model: 'user' | 'item', query: Query) => {
        const { args, hydrate } = createAdapter(model === 'user' ? 'User' : 'Item').execute(query);
        const records = await database.client[model].findMany(args);

        await hydrate(records);

        return records as ObjectLiteral[];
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

            expect(await runPrisma('user', query)).toEqual(runMemoryUsers(query));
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

            expect(await runPrisma('item', query)).toEqual(runMemoryItems(query));
        });

        it('should mount every served name of an included relation', async () => {
            const query = buildQuery({ relations: ['user'] });
            const view = (records: ObjectLiteral[]) => records.map((record) => [record.id, record.user.locale, record.user.theme, 'settings' in record.user]);

            expect(view(await runPrisma('item', query))).toEqual(view(runMemoryItems(query)));
            expect(view(await runPrisma('item', query))).toEqual([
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

            expect(await runPrisma('user', query)).toEqual(runMemoryUsers(query));
        });

        it('should fold the case of a string operand where the connector can', async () => {
            const query = buildQuery({ fields: ['id'], filters: eq('locale', 'DE') });
            const ids = (await runPrisma('user', query)).map((record) => record.id);

            // sqlite has no `mode: 'insensitive'`: the documented limitation.
            expect(ids).toEqual(database.provider === 'sqlite' ? [] : runMemoryUsers(query).map((record) => record.id));
        });

        it.each<[string, ICondition]>([
            ['a to-one relation', eq('user.locale', 'de')],
            ['its negation', not(eq('user.locale', 'de'))],
            ['depth two', eq('user.realm.users.locale', 'fr')],
            ['the negation at depth two', not(eq('user.realm.users.theme', 'dark'))],
        ])('should select the items of %s as memory does', async (_name, filters) => {
            const query = buildQuery({ fields: ['id'], filters });

            expect(await runPrisma('item', query)).toEqual(runMemoryItems(query));
        });
    });
});
