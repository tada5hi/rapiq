/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import {
    Field,
    FieldOperator,
    Fields,
    ITSELF,
    Pagination,
    Query,
    Relation,
    Relations,
    SchemaRegistry,
    Sort,
    Sorts,
    and,
    defineSchema,
    eq,
    inArray,
    isObject,
    not,
    or,
    startsWith,
} from '@rapiq/core';

/**
 * Parity cases for key resolvers: queries over keys served from rows
 * stored apart from their owner, with the records every backend must
 * answer. An adapter suite builds the query of a case
 * ({@link buildKeyResolverParityQuery}, sorted by `id`), runs it against
 * its engine over {@link keyResolverParityData}, mounts the served keys,
 * runs the post-fetch pass (`applyFieldConditions`) and compares, after
 * {@link projectKeyResolverParityRecords}, with `expected` and with
 * `@rapiq/adapter-memory` over the same rows.
 *
 * Serving setup every consumer reproduces:
 * - `settings`: the flat names `locale` and `theme` from `user_settings`
 *   rows (`user_id`, `name`, `value`) whose `kind` is `setting`, served on
 *   every `users` record a query reaches (the root of a `users` query,
 *   `realm.users`, `user`, `user.realm.users`). A requested flat name
 *   without a row mounts `null`.
 * - `attributes`: every key below the wildcard prefix `attributes` from
 *   `user_attributes` rows, mounted as a map (a key without a row is
 *   absent, a record without rows reads `{}`). The cases read it on the
 *   root `users` record only.
 *
 * Every consumer registers its resolvers under the schema `user` and
 * reads the schemas of a query's records through
 * {@link createKeyResolverParitySchema}.
 */
export type KeyResolverParityCase = {
    id: string,
    label: string,
    root: 'users' | 'items',
    input: {
        relations?: string[],
        /**
         * Field names, a leading `-` marking an exclusion.
         */
        fields?: string[],
        /**
         * The name suffix condition of the whole-prefix read `attributes`
         * (a field of the fieldset): it hides the keys failing it.
         */
        nameSuffixCondition?: ICondition,
        /**
         * The field conditions of fields of the fieldset, by name: each
         * hides its field's value on the records failing it.
         */
        conditions?: Record<string, ICondition>,
        filters?: ICondition,
        pagination?: { limit: number, offset: number },
    },
    expected: ObjectLiteral[],
};

/**
 * The schema of the root records of a query and the registry of every
 * schema it reaches: a user, its realm (whose `users` are users), an
 * item (whose `user` is a user). The key-value resolvers are registered
 * under `user` and serve every user record a query reaches. A fresh
 * registry per call.
 */
export function createKeyResolverParitySchema(root: 'users' | 'items') : { schema: string, registry: SchemaRegistry } {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({ name: 'user' }));
    registry.add(defineSchema({ name: 'realm', schemaMapping: { users: 'user' } }));
    // `user` declared a relation: plain SQL knows a relation a field
    // names whole by its schema only.
    registry.add(defineSchema({ name: 'item', schemaMapping: { user: 'user' } }));

    return { schema: root === 'users' ? 'user' : 'item', registry };
}

/**
 * The condition every `user_settings` row the `settings` resolver
 * serves satisfies.
 */
export const keyResolverParitySettingsCondition = eq('kind', 'setting');

export const keyResolverParityData = {
    realms: [{ id: 1, name: 'master' }, { id: 2, name: 'shire' }],
    // user 2 has no realm: a null to-one.
    users: [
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
    ],
    items: [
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
        // the user without a realm.
        {
            id: 5,
            title: 'wand',
            user_id: 2,
        },
    ],
    user_settings: [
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
        // the source condition (`kind` = `setting`) excludes this row everywhere.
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
    ],
    user_attributes: [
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
        // two keys differing in case: a LIKE of sqlite or a case-insensitive
        // collation reads both for `app.%`, the post-fetch pass keeps one.
        {
            id: 4,
            user_id: 3,
            name: 'APP.secret',
            value: 's',
        },
        {
            id: 5,
            user_id: 3,
            name: 'app.mode',
            value: 'x',
        },
    ],
};

export const keyResolverParityCases : KeyResolverParityCase[] = [
    {
        id: 'U1',
        label: 'nin with null via to-many',
        root: 'users',
        input: { fields: ['id'], filters: not(inArray('realm.users.locale', ['de', null])) },
        expected: [
            { id: 3 },
        ],
    },
    {
        id: 'U2',
        label: 'in with null via to-many',
        root: 'users',
        input: { fields: ['id'], filters: inArray('realm.users.locale', ['fr', null]) },
        expected: [
            { id: 1 },
            { id: 2 },
            { id: 3 },
            { id: 4 },
        ],
    },
    {
        id: 'U3',
        label: 'served+column same element (none)',
        root: 'users',
        input: { fields: ['id'], filters: and(eq('realm.users.locale', 'de'), eq('realm.users.email', '4@example.com')) },
        expected: [],
    },
    {
        id: 'U4',
        label: 'served+column same element',
        root: 'users',
        input: { fields: ['id'], filters: and(eq('realm.users.locale', 'de'), eq('realm.users.id', 1)) },
        expected: [
            { id: 1 },
            { id: 4 },
        ],
    },
    {
        id: 'U5',
        label: 'negated same element',
        root: 'users',
        input: { fields: ['id'], filters: not(and(eq('realm.users.locale', 'de'), eq('realm.users.id', 1))) },
        expected: [
            { id: 1 },
            { id: 2 },
            { id: 3 },
            { id: 4 },
        ],
    },
    {
        id: 'U6',
        label: 'or root/to-many',
        root: 'users',
        input: { fields: ['id'], filters: or(eq('locale', 'de'), eq('realm.users.locale', 'fr')) },
        expected: [
            { id: 1 },
            { id: 3 },
        ],
    },
    {
        id: 'U7',
        label: 'null via to-many',
        root: 'users',
        input: { fields: ['id'], filters: eq('realm.users.theme', null) },
        expected: [
            { id: 1 },
            { id: 2 },
            { id: 3 },
            { id: 4 },
        ],
    },
    {
        id: 'U8',
        label: 'not null via to-many',
        root: 'users',
        input: { fields: ['id'], filters: not(eq('realm.users.theme', null)) },
        expected: [
            { id: 1 },
            { id: 4 },
        ],
    },
    {
        id: 'U9',
        label: 'dotted prefix key',
        root: 'users',
        input: { fields: ['id'], filters: eq('attributes.app.theme', 'dark') },
        expected: [
            { id: 1 },
        ],
    },
    {
        id: 'U10',
        label: 'negated prefix key',
        root: 'users',
        input: { fields: ['id'], filters: not(eq('attributes.department', 'sales')) },
        expected: [
            { id: 2 },
            { id: 3 },
            { id: 4 },
        ],
    },
    {
        id: 'U11',
        label: 'prefix key null',
        root: 'users',
        input: { fields: ['id'], filters: eq('attributes.department', null) },
        expected: [
            { id: 3 },
            { id: 4 },
        ],
    },
    {
        id: 'U12',
        label: 'or served+column on to-many',
        root: 'users',
        input: { fields: ['id'], filters: or(eq('realm.users.locale', 'fr'), eq('realm.users.id', 2)) },
        expected: [
            { id: 3 },
        ],
    },
    {
        id: 'F1',
        label: 'root exclusion',
        root: 'users',
        input: { fields: ['-locale'] },
        expected: [
            {
                id: 1,
                email: '1@example.com',
                realm_id: 1,
                theme: 'dark',
            },
            {
                id: 2,
                email: '2@example.com',
                realm_id: null,
                theme: null,
            },
            {
                id: 3,
                email: '3@example.com',
                realm_id: 2,
                theme: null,
            },
            {
                id: 4,
                email: '4@example.com',
                realm_id: 1,
                theme: null,
            },
        ],
    },
    {
        id: 'F1b',
        label: 'root exclusion with column',
        root: 'users',
        input: { fields: ['id', '-locale'] },
        expected: [
            { id: 1 },
            { id: 2 },
            { id: 3 },
            { id: 4 },
        ],
    },
    {
        id: 'F2',
        label: 'whole-prefix read exclusion',
        root: 'users',
        input: { fields: ['id', 'attributes', '-attributes.department'] },
        expected: [
            { id: 1, attributes: { 'app.theme': 'dark' } },
            { id: 2, attributes: {} },
            { id: 3, attributes: { 'APP.secret': 's', 'app.mode': 'x' } },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'F3',
        label: 'whole-prefix read dotted exclusion',
        root: 'users',
        input: { fields: ['id', 'attributes', '-attributes.app.theme'] },
        expected: [
            { id: 1, attributes: { department: 'sales' } },
            { id: 2, attributes: { department: 'ops' } },
            { id: 3, attributes: { 'APP.secret': 's', 'app.mode': 'x' } },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'F4',
        label: 'to-many exclusion',
        root: 'users',
        input: { relations: ['realm', 'realm.users'], fields: ['-realm.users.locale'] },
        expected: [
            {
                id: 1,
                email: '1@example.com',
                realm_id: 1,
                realm: {
                    id: 1,
                    name: 'master',
                    users: [
                        {
                            id: 1,
                            email: '1@example.com',
                            realm_id: 1,
                            theme: 'dark',
                        },
                        {
                            id: 4,
                            email: '4@example.com',
                            realm_id: 1,
                            theme: null,
                        },
                    ],
                },
                locale: 'de',
                theme: 'dark',
            },
            {
                id: 2,
                email: '2@example.com',
                realm_id: null,
                realm: null,
                locale: 'en',
                theme: null,
            },
            {
                id: 3,
                email: '3@example.com',
                realm_id: 2,
                realm: {
                    id: 2,
                    name: 'shire',
                    users: [
                        {
                            id: 3,
                            email: '3@example.com',
                            realm_id: 2,
                            theme: null,
                        },
                    ],
                },
                locale: 'fr',
                theme: null,
            },
            {
                id: 4,
                email: '4@example.com',
                realm_id: 1,
                realm: {
                    id: 1,
                    name: 'master',
                    users: [
                        {
                            id: 1,
                            email: '1@example.com',
                            realm_id: 1,
                            theme: 'dark',
                        },
                        {
                            id: 4,
                            email: '4@example.com',
                            realm_id: 1,
                            theme: null,
                        },
                    ],
                },
                locale: null,
                theme: null,
            },
        ],
    },
    {
        id: 'F5',
        label: 'two dotted named keys',
        root: 'users',
        input: { fields: ['id', 'attributes.app.theme', 'attributes.department'] },
        expected: [
            {
                id: 1,
                attributes: {
                    department: 'sales',
                    'app.theme': 'dark',
                },
            },
            {
                id: 2,
                attributes: { department: 'ops' },
            },
            {
                id: 3,
                attributes: {},
            },
            {
                id: 4,
                attributes: {},
            },
        ],
    },
    {
        id: 'F6',
        label: 'whole-prefix read',
        root: 'users',
        input: { fields: ['id', 'attributes'] },
        expected: [
            { id: 1, attributes: { department: 'sales', 'app.theme': 'dark' } },
            { id: 2, attributes: { department: 'ops' } },
            { id: 3, attributes: { 'APP.secret': 's', 'app.mode': 'x' } },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'F7',
        label: 'page with a to-many served filter',
        root: 'users',
        input: {
            fields: ['id', 'locale'], 
            filters: eq('realm.users.locale', 'de'), 
            pagination: { limit: 1, offset: 1 }, 
        },
        expected: [
            {
                id: 4,
                locale: null,
            },
        ],
    },
    {
        id: 'F8',
        label: 'included to-many, no fields',
        root: 'users',
        input: { relations: ['realm', 'realm.users'] },
        expected: [
            {
                id: 1,
                email: '1@example.com',
                realm_id: 1,
                realm: {
                    id: 1,
                    name: 'master',
                    users: [
                        {
                            id: 1,
                            email: '1@example.com',
                            realm_id: 1,
                            locale: 'de',
                            theme: 'dark',
                        },
                        {
                            id: 4,
                            email: '4@example.com',
                            realm_id: 1,
                            locale: null,
                            theme: null,
                        },
                    ],
                },
                locale: 'de',
                theme: 'dark',
            },
            {
                id: 2,
                email: '2@example.com',
                realm_id: null,
                realm: null,
                locale: 'en',
                theme: null,
            },
            {
                id: 3,
                email: '3@example.com',
                realm_id: 2,
                realm: {
                    id: 2,
                    name: 'shire',
                    users: [
                        {
                            id: 3,
                            email: '3@example.com',
                            realm_id: 2,
                            locale: 'fr',
                            theme: null,
                        },
                    ],
                },
                locale: 'fr',
                theme: null,
            },
            {
                id: 4,
                email: '4@example.com',
                realm_id: 1,
                realm: {
                    id: 1,
                    name: 'master',
                    users: [
                        {
                            id: 1,
                            email: '1@example.com',
                            realm_id: 1,
                            locale: 'de',
                            theme: 'dark',
                        },
                        {
                            id: 4,
                            email: '4@example.com',
                            realm_id: 1,
                            locale: null,
                            theme: null,
                        },
                    ],
                },
                locale: null,
                theme: null,
            },
        ],
    },
    {
        id: 'F9',
        label: 'to-many narrowed to column',
        root: 'users',
        input: { relations: ['realm', 'realm.users'], fields: ['id', 'realm.users.email'] },
        expected: [
            {
                id: 1,
                realm: {
                    id: 1,
                    name: 'master',
                    users: [
                        { email: '1@example.com' },
                        { email: '4@example.com' },
                    ],
                },
            },
            {
                id: 2,
                realm: null,
            },
            {
                id: 3,
                realm: {
                    id: 2,
                    name: 'shire',
                    users: [
                        { email: '3@example.com' },
                    ],
                },
            },
            {
                id: 4,
                realm: {
                    id: 1,
                    name: 'master',
                    users: [
                        { email: '1@example.com' },
                        { email: '4@example.com' },
                    ],
                },
            },
        ],
    },
    {
        id: 'F10',
        label: 'prefix key without a row',
        root: 'users',
        input: { fields: ['id', 'attributes.nope'] },
        expected: [
            {
                id: 1,
                attributes: {},
            },
            {
                id: 2,
                attributes: {},
            },
            {
                id: 3,
                attributes: {},
            },
            {
                id: 4,
                attributes: {},
            },
        ],
    },
    {
        id: 'F11',
        label: 'to-many served name no include',
        root: 'users',
        input: { fields: ['id', 'realm.users.locale'] },
        expected: [
            {
                id: 1,
                realm: {
                    users: [
                        { locale: 'de' },
                        { locale: null },
                    ],
                },
            },
            {
                id: 2,
                realm: null,
            },
            {
                id: 3,
                realm: {
                    users: [
                        { locale: 'fr' },
                    ],
                },
            },
            {
                id: 4,
                realm: {
                    users: [
                        { locale: 'de' },
                        { locale: null },
                    ],
                },
            },
        ],
    },
    {
        id: 'I1',
        label: 'in with null via to-one',
        root: 'items',
        input: { fields: ['id'], filters: inArray('user.locale', ['de', null]) },
        expected: [
            { id: 1 },
            { id: 2 },
            { id: 4 },
        ],
    },
    {
        id: 'I1b',
        label: 'nin with null via to-one',
        root: 'items',
        input: { fields: ['id'], filters: not(inArray('user.locale', ['de', null])) },
        expected: [
            { id: 3 },
            { id: 5 },
        ],
    },
    {
        id: 'I2',
        label: 'null via null to-one then to-many',
        root: 'items',
        // item 5: its user has no realm, so no realm user to bind.
        input: { fields: ['id'], filters: eq('user.realm.users.locale', null) },
        expected: [
            { id: 1 },
            { id: 2 },
            { id: 4 },
            { id: 5 },
        ],
    },
    {
        id: 'I2b',
        label: 'not null via null to-one then to-many',
        root: 'items',
        // item 5 (a user without a realm) is the complement of I2's.
        input: { fields: ['id'], filters: not(eq('user.realm.users.locale', null)) },
        expected: [
            { id: 1 },
            { id: 2 },
            { id: 3 },
            { id: 4 },
        ],
    },
    {
        id: 'I3',
        label: 'to-one exclusion',
        root: 'items',
        input: { relations: ['user'], fields: ['-user.locale'] },
        expected: [
            {
                id: 1,
                title: 'book',
                user_id: 1,
                user: {
                    id: 1,
                    email: '1@example.com',
                    realm_id: 1,
                    theme: 'dark',
                },
            },
            {
                id: 2,
                title: 'ring',
                user_id: 1,
                user: {
                    id: 1,
                    email: '1@example.com',
                    realm_id: 1,
                    theme: 'dark',
                },
            },
            {
                id: 3,
                title: 'cloak',
                user_id: 3,
                user: {
                    id: 3,
                    email: '3@example.com',
                    realm_id: 2,
                    theme: null,
                },
            },
            {
                id: 4,
                title: 'staff',
                user_id: 4,
                user: {
                    id: 4,
                    email: '4@example.com',
                    realm_id: 1,
                    theme: null,
                },
            },
            {
                id: 5,
                title: 'wand',
                user_id: 2,
                user: {
                    id: 2,
                    email: '2@example.com',
                    realm_id: null,
                    theme: null,
                },
            },
        ],
    },
    {
        id: 'I4',
        label: 'nested pick under included user',
        root: 'items',
        input: { relations: ['user', 'user.realm'], fields: ['id', 'user.realm.name'] },
        expected: [
            {
                id: 1,
                user: {
                    id: 1,
                    email: '1@example.com',
                    realm_id: 1,
                    realm: { name: 'master' },
                    locale: 'de',
                    theme: 'dark',
                },
            },
            {
                id: 2,
                user: {
                    id: 1,
                    email: '1@example.com',
                    realm_id: 1,
                    realm: { name: 'master' },
                    locale: 'de',
                    theme: 'dark',
                },
            },
            {
                id: 3,
                user: {
                    id: 3,
                    email: '3@example.com',
                    realm_id: 2,
                    realm: { name: 'shire' },
                    locale: 'fr',
                    theme: null,
                },
            },
            {
                id: 4,
                user: {
                    id: 4,
                    email: '4@example.com',
                    realm_id: 1,
                    realm: { name: 'master' },
                    locale: null,
                    theme: null,
                },
            },
            {
                id: 5,
                user: {
                    id: 2,
                    email: '2@example.com',
                    realm_id: null,
                    realm: null,
                    locale: 'en',
                    theme: null,
                },
            },
        ],
    },
    {
        id: 'I5',
        label: 'named + exclusion',
        root: 'items',
        input: { relations: ['user'], fields: ['id', 'user.locale', '-user.theme'] },
        expected: [
            {
                id: 1,
                user: { locale: 'de' },
            },
            {
                id: 2,
                user: { locale: 'de' },
            },
            {
                id: 3,
                user: { locale: 'fr' },
            },
            {
                id: 4,
                user: { locale: null },
            },
            {
                id: 5,
                user: { locale: 'en' },
            },
        ],
    },
    {
        id: 'I6',
        label: 'served name without include',
        root: 'items',
        input: { fields: ['id', 'user.theme'] },
        expected: [
            {
                id: 1,
                user: { theme: 'dark' },
            },
            {
                id: 2,
                user: { theme: 'dark' },
            },
            {
                id: 3,
                user: { theme: null },
            },
            {
                id: 4,
                user: { theme: null },
            },
            {
                id: 5,
                user: { theme: null },
            },
        ],
    },
    {
        id: 'I7',
        label: 'nested to-many included w/o fields',
        root: 'items',
        input: { relations: ['user', 'user.realm', 'user.realm.users'] },
        expected: [
            {
                id: 1,
                title: 'book',
                user_id: 1,
                user: {
                    id: 1,
                    email: '1@example.com',
                    realm_id: 1,
                    realm: {
                        id: 1,
                        name: 'master',
                        users: [
                            {
                                id: 1,
                                email: '1@example.com',
                                realm_id: 1,
                                locale: 'de',
                                theme: 'dark',
                            },
                            {
                                id: 4,
                                email: '4@example.com',
                                realm_id: 1,
                                locale: null,
                                theme: null,
                            },
                        ],
                    },
                    locale: 'de',
                    theme: 'dark',
                },
            },
            {
                id: 2,
                title: 'ring',
                user_id: 1,
                user: {
                    id: 1,
                    email: '1@example.com',
                    realm_id: 1,
                    realm: {
                        id: 1,
                        name: 'master',
                        users: [
                            {
                                id: 1,
                                email: '1@example.com',
                                realm_id: 1,
                                locale: 'de',
                                theme: 'dark',
                            },
                            {
                                id: 4,
                                email: '4@example.com',
                                realm_id: 1,
                                locale: null,
                                theme: null,
                            },
                        ],
                    },
                    locale: 'de',
                    theme: 'dark',
                },
            },
            {
                id: 3,
                title: 'cloak',
                user_id: 3,
                user: {
                    id: 3,
                    email: '3@example.com',
                    realm_id: 2,
                    realm: {
                        id: 2,
                        name: 'shire',
                        users: [
                            {
                                id: 3,
                                email: '3@example.com',
                                realm_id: 2,
                                locale: 'fr',
                                theme: null,
                            },
                        ],
                    },
                    locale: 'fr',
                    theme: null,
                },
            },
            {
                id: 4,
                title: 'staff',
                user_id: 4,
                user: {
                    id: 4,
                    email: '4@example.com',
                    realm_id: 1,
                    realm: {
                        id: 1,
                        name: 'master',
                        users: [
                            {
                                id: 1,
                                email: '1@example.com',
                                realm_id: 1,
                                locale: 'de',
                                theme: 'dark',
                            },
                            {
                                id: 4,
                                email: '4@example.com',
                                realm_id: 1,
                                locale: null,
                                theme: null,
                            },
                        ],
                    },
                    locale: null,
                    theme: null,
                },
            },
            {
                id: 5,
                title: 'wand',
                user_id: 2,
                user: {
                    id: 2,
                    email: '2@example.com',
                    realm_id: null,
                    realm: null,
                    locale: 'en',
                    theme: null,
                },
            },
        ],
    },
    {
        id: 'I8',
        label: 'same element to-one',
        root: 'items',
        input: { fields: ['id'], filters: and(eq('user.locale', 'fr'), eq('user.email', '3@example.com')) },
        expected: [
            { id: 3 },
        ],
    },
    {
        id: 'I9',
        label: 'not served to-one null',
        root: 'items',
        input: { fields: ['id'], filters: not(eq('user.theme', 'dark')) },
        expected: [
            { id: 3 },
            { id: 4 },
            { id: 5 },
        ],
    },
    {
        id: 'N1',
        label: 'name suffix condition: startsWith, a case variant hidden',
        root: 'users',
        input: { fields: ['id', 'attributes'], nameSuffixCondition: startsWith(ITSELF, 'app.') },
        expected: [
            { id: 1, attributes: { 'app.theme': 'dark' } },
            { id: 2, attributes: {} },
            { id: 3, attributes: { 'app.mode': 'x' } },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'N2',
        label: 'name suffix condition: not()',
        root: 'users',
        input: { fields: ['id', 'attributes'], nameSuffixCondition: not(eq(ITSELF, 'department')) },
        expected: [
            { id: 1, attributes: { 'app.theme': 'dark' } },
            { id: 2, attributes: {} },
            { id: 3, attributes: { 'APP.secret': 's', 'app.mode': 'x' } },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'N3',
        label: 'name suffix condition: eq on a case variant',
        root: 'users',
        input: { fields: ['id', 'attributes'], nameSuffixCondition: eq(ITSELF, 'APP.secret') },
        expected: [
            { id: 1, attributes: {} },
            { id: 2, attributes: {} },
            { id: 3, attributes: { 'APP.secret': 's' } },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'N4',
        label: 'name suffix condition: in, next to an exclusion',
        root: 'users',
        input: {
            fields: ['id', 'attributes', '-attributes.app.theme'],
            nameSuffixCondition: or(inArray(ITSELF, ['app.theme', 'app.mode', 'department']), eq(ITSELF, 'nope')),
        },
        expected: [
            { id: 1, attributes: { department: 'sales' } },
            { id: 2, attributes: { department: 'ops' } },
            { id: 3, attributes: { 'app.mode': 'x' } },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'N5',
        label: 'name suffix condition: not(startsWith), a case variant kept',
        root: 'users',
        // a load narrowed by `not like 'app.%'` would drop `APP.secret`
        // under a case-insensitive LIKE (sqlite, mysql).
        input: { fields: ['id', 'attributes'], nameSuffixCondition: not(startsWith(ITSELF, 'app.')) },
        expected: [
            { id: 1, attributes: { department: 'sales' } },
            { id: 2, attributes: { department: 'ops' } },
            { id: 3, attributes: { 'APP.secret': 's' } },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'N6',
        label: 'whole-prefix read excluding a case variant of a key',
        root: 'users',
        // a load narrowed by `not in ('app.secret')` would drop
        // `APP.secret` under a case-insensitive collation (mysql).
        input: { fields: ['id', 'attributes', '-attributes.app.secret'] },
        expected: [
            { id: 1, attributes: { department: 'sales', 'app.theme': 'dark' } },
            { id: 2, attributes: { department: 'ops' } },
            { id: 3, attributes: { 'APP.secret': 's', 'app.mode': 'x' } },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'N7',
        label: 'named read of a case variant of a key',
        root: 'users',
        // `in ('app.secret')` returns `APP.secret` under a
        // case-insensitive collation: the mount takes only the exact name.
        input: { fields: ['id', 'attributes.app.secret'] },
        expected: [
            { id: 1, attributes: {} },
            { id: 2, attributes: {} },
            { id: 3, attributes: {} },
            { id: 4, attributes: {} },
        ],
    },
    {
        id: 'C1',
        label: 'field conditions on named keys of a prefix, failing',
        root: 'users',
        // a named key is the literal entry of the map, judged on the
        // record carrying the map: a failing condition removes that
        // entry alone. Judged on the map itself, the negations would
        // hold (`email` and `realm_id` are no keys of it).
        input: {
            fields: ['id', 'email', 'realm_id', 'attributes.department', 'attributes.app.theme'],
            conditions: {
                'attributes.department': not(eq('email', '2@example.com')),
                'attributes.app.theme': not(eq('realm_id', 1)),
            },
        },
        expected: [
            {
                id: 1,
                email: '1@example.com',
                realm_id: 1,
                attributes: { department: 'sales' },
            },
            {
                id: 2,
                email: '2@example.com',
                realm_id: null,
                attributes: {},
            },
            {
                id: 3,
                email: '3@example.com',
                realm_id: 2,
                attributes: {},
            },
            {
                id: 4,
                email: '4@example.com',
                realm_id: 1,
                attributes: {},
            },
        ],
    },
    {
        id: 'C2',
        label: 'field conditions on named keys of a prefix, holding',
        root: 'users',
        input: {
            fields: ['id', 'realm_id', 'attributes.department', 'attributes.app.theme'],
            conditions: {
                'attributes.department': eq('realm_id', 1),
                'attributes.app.theme': eq('realm_id', 1),
            },
        },
        expected: [
            {
                id: 1, 
                realm_id: 1, 
                attributes: { department: 'sales', 'app.theme': 'dark' }, 
            },
            {
                id: 2, 
                realm_id: null, 
                attributes: {}, 
            },
            {
                id: 3, 
                realm_id: 2, 
                attributes: {}, 
            },
            {
                id: 4, 
                realm_id: 1, 
                attributes: {}, 
            },
        ],
    },
];

// -----------------------------------------------------------

/**
 * The query of a case input, sorted by `id`.
 */
export function buildKeyResolverParityQuery(input: KeyResolverParityCase['input']) : Query {
    const fields = (input.fields || []).map((name) => {
        if (name.startsWith('-')) {
            return new Field(name.substring(1), FieldOperator.EXCLUDE);
        }

        if (name === 'attributes' && input.nameSuffixCondition) {
            return new Field(name, undefined, undefined, input.nameSuffixCondition);
        }

        return new Field(name, undefined, input.conditions ? input.conditions[name] : undefined);
    });

    return new Query({
        relations: new Relations((input.relations || []).map((name) => new Relation(name))),
        fields: new Fields(fields),
        sorts: new Sorts([new Sort('id')]),
        ...(input.filters ? { filters: and(input.filters) } : {}),
        ...(input.pagination ? { pagination: new Pagination(input.pagination.limit, input.pagination.offset) } : {}),
    });
}

type ParityTable = 'users' | 'realms' | 'items';

const PARITY_COLUMNS : Record<ParityTable, string[]> = {
    users: ['id', 'email', 'realm_id', 'locale', 'theme'],
    realms: ['id', 'name'],
    items: ['id', 'title', 'user_id'],
};

const PARITY_RELATIONS : Record<ParityTable, Record<string, ParityTable>> = {
    users: { realm: 'realms', items: 'items' },
    realms: { users: 'users' },
    items: { user: 'users' },
};

/**
 * The records of `root` with every relation a case may reach nested,
 * as `@rapiq/adapter-memory` reads them: a user's realm with its users
 * (those without a realm of their own), an item's user likewise.
 */
export function buildKeyResolverParityRecords(root: KeyResolverParityCase['root']) : ObjectLiteral[] {
    const {
        realms, 
        users, 
        items, 
    } = keyResolverParityData;

    const user = (input: typeof users[number]) : ObjectLiteral => {
        const realm = realms.find((item) => item.id === input.realm_id);

        return {
            ...input,
            realm: realm ? {
                ...realm,
                users: users.filter((other) => other.realm_id === realm.id).map((other) => ({ ...other })),
            } : null,
        };
    };

    if (root === 'users') {
        return users.map((item) => user(item));
    }

    return items.map((item) => ({
        ...item,
        user: user(users.find((other) => other.id === item.user_id)!),
    }));
}

/**
 * The records of a case in the shape `expected` lists them: the columns
 * of {@link keyResolverParityData}, the served keys and the relations the
 * input requests (included, or named by a field below them); a relation
 * the input does not request is dropped (`@rapiq/adapter-memory` returns
 * the relations its input records carry). `ignore` names, per table, the
 * columns a backend's fixture carries beyond those; any other property
 * is an error, so a leftover relation of rows cannot hide.
 */
export function projectKeyResolverParityRecords(
    records: ObjectLiteral[],
    parityCase: Pick<KeyResolverParityCase, 'root' | 'input'>,
    ignore: Partial<Record<ParityTable, string[]>> = {},
) : ObjectLiteral[] {
    const { input } = parityCase;
    const fields = (input.fields || []).filter((name) => !name.startsWith('-'));
    const requested = (path: string) => (input.relations || []).some((item) => item === path || item.startsWith(`${path}.`)) ||
        fields.some((name) => name.startsWith(`${path}.`));

    const project = (value: unknown, table: ParityTable, path: string) : unknown => {
        if (Array.isArray(value)) {
            return value.map((element) => project(element, table, path));
        }

        if (value === null || typeof value !== 'object') {
            return value;
        }

        const output : ObjectLiteral = {};

        for (const [key, child] of Object.entries(value)) {
            const target = PARITY_RELATIONS[table][key];
            const childPath = path ? `${path}.${key}` : key;

            if (target) {
                if (requested(childPath)) {
                    output[key] = project(child, target, childPath);
                }

                continue;
            }

            // a mounted map is copied plain; anything else (a backend
            // mounting none) is kept, so the comparison fails on it.
            if (table === 'users' && key === 'attributes') {
                output[key] = isObject(child) ? { ...child } : child;

                continue;
            }

            if (PARITY_COLUMNS[table].includes(key)) {
                output[key] = child;

                continue;
            }

            if ((ignore[table] || []).includes(key)) {
                continue;
            }

            throw new Error(`The parity record carries the unexpected property ${childPath}.`);
        }

        return output;
    };

    return records.map((record) => project(record, parityCase.root, '') as ObjectLiteral);
}
