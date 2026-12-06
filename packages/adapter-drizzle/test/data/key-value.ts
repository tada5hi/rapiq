/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import Database from 'better-sqlite3';
import { defineRelations } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { ObjectLiteral } from '@rapiq/core';
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import type { Datamodel } from '../../src';

/**
 * The key-value source fixture: users own two side tables
 * (`user_settings`, `user_attributes`) and are reached through a
 * to-one relation (`items.user`) and a to-many one (`realms.users`).
 */
export const keyValueDatamodel : Datamodel = {
    users: {
        columns: {
            id: {
                dataType: 'number',
                nullable: false,
                primary: true,
            },
            email: { dataType: 'string', nullable: false },
            realm_id: { dataType: 'number', nullable: true },
        },
        relations: {
            realm: { target: 'realms', many: false },
            items: { target: 'items', many: true },
            settings: { target: 'user_settings', many: true },
            attributeRows: { target: 'user_attributes', many: true },
        },
    },
    realms: {
        columns: {
            id: {
                dataType: 'number',
                nullable: false,
                primary: true,
            },
            name: { dataType: 'string', nullable: false },
        },
        relations: { users: { target: 'users', many: true } },
    },
    items: {
        columns: {
            id: {
                dataType: 'number',
                nullable: false,
                primary: true,
            },
            title: { dataType: 'string', nullable: false },
            user_id: { dataType: 'number', nullable: false },
        },
        relations: { user: { target: 'users', many: false } },
    },
    user_settings: {
        columns: {
            id: {
                dataType: 'number',
                nullable: false,
                primary: true,
            },
            user_id: { dataType: 'number', nullable: false },
            kind: { dataType: 'string', nullable: false },
            name: { dataType: 'string', nullable: false },
            value: { dataType: 'string', nullable: true },
        },
        relations: { user: { target: 'users', many: false } },
    },
    user_attributes: {
        columns: {
            id: {
                dataType: 'number',
                nullable: false,
                primary: true,
            },
            user_id: { dataType: 'number', nullable: false },
            name: { dataType: 'string', nullable: false },
            value: { dataType: 'string', nullable: true },
        },
        relations: { user: { target: 'users', many: false } },
    },
};

/**
 * A schema per table of `datamodel`, named like it, each relation mapped
 * to the schema of its target: the schemas a query of the fixture reaches.
 */
export function defineDatamodelSchemas(datamodel: Datamodel) : SchemaRegistry {
    const registry = new SchemaRegistry();

    for (const [name, table] of Object.entries(datamodel)) {
        registry.add(defineSchema({
            name,
            schemaMapping: Object.fromEntries(Object.entries(table.relations || {}).map(([key, relation]) => [key, relation.target])),
        }));
    }

    return registry;
}

// -----------------------------------------------------------

const realms = sqliteTable('realms', {
    id: integer('id').primaryKey(),
    name: text('name').notNull(),
});

const users = sqliteTable('users', {
    id: integer('id').primaryKey(),
    email: text('email').notNull(),
    realm_id: integer('realm_id'),
});

const items = sqliteTable('items', {
    id: integer('id').primaryKey(),
    title: text('title').notNull(),
    user_id: integer('user_id').notNull(),
});

const userSettings = sqliteTable('user_settings', {
    id: integer('id').primaryKey(),
    user_id: integer('user_id').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    value: text('value'),
});

const userAttributes = sqliteTable('user_attributes', {
    id: integer('id').primaryKey(),
    user_id: integer('user_id').notNull(),
    name: text('name').notNull(),
    value: text('value'),
});

const schema = {
    realms,
    users,
    items,
    user_settings: userSettings,
    user_attributes: userAttributes,
};

const relations = defineRelations(schema, (r) => ({
    realms: { users: r.many.users({ from: r.realms.id, to: r.users.realm_id }) },
    users: {
        realm: r.one.realms({ from: r.users.realm_id, to: r.realms.id }),
        items: r.many.items({ from: r.users.id, to: r.items.user_id }),
        settings: r.many.user_settings({ from: r.users.id, to: r.user_settings.user_id }),
        attributeRows: r.many.user_attributes({ from: r.users.id, to: r.user_attributes.user_id }),
    },
    items: { user: r.one.users({ from: r.items.user_id, to: r.users.id }) },
    user_settings: { user: r.one.users({ from: r.user_settings.user_id, to: r.users.id }) },
    user_attributes: { user: r.one.users({ from: r.user_attributes.user_id, to: r.users.id }) },
}));

export type KeyValueEngine = BetterSQLite3Database<typeof relations>;

const DDL = `
    create table realms (id integer primary key, name text not null);
    create table users (id integer primary key, email text not null, realm_id integer);
    create table items (id integer primary key, title text not null, user_id integer not null);
    create table user_settings (
        id integer primary key,
        user_id integer not null,
        kind text not null,
        name text not null,
        value text
    );
    create table user_attributes (
        id integer primary key,
        user_id integer not null,
        name text not null,
        value text
    );
`;

export type KeyValueEngineInput = Record<keyof typeof schema, ObjectLiteral[]>;

/**
 * A throwaway in-memory database holding the given rows, keyed by
 * table name.
 */
export function createKeyValueEngine(input: KeyValueEngineInput) : KeyValueEngine {
    const client = new Database(':memory:');

    client.exec(DDL);

    for (const [table, rows] of Object.entries(input)) {
        for (const row of rows) {
            const columns = Object.keys(row);

            client
                .prepare(`insert into ${table} (${columns.join(', ')}) values (${columns.map(() => '?').join(', ')})`)
                .run(...columns.map((column) => row[column]));
        }
    }

    return drizzle({ client, relations });
}
