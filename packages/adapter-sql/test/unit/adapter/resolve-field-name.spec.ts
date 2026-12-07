/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */
import type { IQuery, ObjectLiteral } from '@rapiq/core';
import {
    SchemaRegistry,
    defineComputedKey,
    defineQuery,
    defineSchema,
    eq,
} from '@rapiq/core';
import Database from 'better-sqlite3';
import type {
    AdapterOptions,
    FieldsContainerOptions,
    FiltersContainerOptions,
    RelationsAdapter,
    SortsContainerOptions,
} from '../../../src';
import {
    Adapter,
    FieldsAdapter,
    FiltersAdapter,
    SortsAdapter,
    sqlite,
} from '../../../src';

const toSnakeCase = (name: string) => name.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);

/**
 * A root adapter whose fields, filters and sorts adapters map every
 * property name through `map`, wired the way the docs show it.
 */
function createMappingAdapter(map: (name: string) => string, options: AdapterOptions) : Adapter {
    class MappingFieldsAdapter extends FieldsAdapter {
        override resolveFieldName(name: string) : string {
            return map(name);
        }
    }

    class MappingFiltersAdapter extends FiltersAdapter {
        override resolveFieldName(name: string) : string {
            return map(name);
        }
    }

    class MappingSortsAdapter extends SortsAdapter {
        override resolveFieldName(name: string) : string {
            return map(name);
        }
    }

    class MappingAdapter extends Adapter {
        protected override createFieldsAdapter(relations: RelationsAdapter, options: FieldsContainerOptions) {
            return new MappingFieldsAdapter(relations, options);
        }

        protected override createFiltersAdapter(relations: RelationsAdapter, options: FiltersContainerOptions) {
            return new MappingFiltersAdapter(relations, options);
        }

        protected override createSortsAdapter(relations: RelationsAdapter, options: SortsContainerOptions) {
            return new MappingSortsAdapter(relations, options);
        }
    }

    return new MappingAdapter(options);
}

function createAdapter() {
    const registry = new SchemaRegistry();
    const realmLabel = defineComputedKey<ObjectLiteral>({
        name: 'realmLabel',
        requires: ['realmId'],
        compute: (user) => `realm-${user.realmId}`,
    });

    registry.add(defineSchema({ name: 'user', keyResolvers: [realmLabel] }));

    return createMappingAdapter(toSnakeCase, {
        ...sqlite,
        rootAlias: 'users',
        schema: 'user',
        registry,
    });
}

async function execute(db: Database.Database, query: IQuery) : Promise<ObjectLiteral[]> {
    const fragments = createAdapter().execute(query);
    const sql = `select ${fragments.columns.join(', ')} from users \`users\`` +
        `${fragments.where ? ` where ${fragments.where}` : ''}` +
        `${fragments.orderBy.length > 0 ? ` order by ${fragments.orderBy.join(', ')}` : ''}`;
    const records = db.prepare(sql).all(...fragments.params as unknown[]) as ObjectLiteral[];

    for (const load of fragments.loads || []) {
        await load.merge(records, load.fetch ? load.fetch(load.referenceIds(records)) : []);
    }

    return records;
}

describe('src/adapter (resolveFieldName hook)', () => {
    let db : Database.Database;

    beforeAll(() => {
        db = new Database(':memory:');
        db.exec(`
            create table users (id integer primary key, display_name text, realm_id integer, created_at text);
            insert into users values (1, 'a', 1, '2026-01-01'), (2, 'b', 2, '2026-01-02'), (3, 'b', 2, '2026-01-03');
        `);
    });

    afterAll(() => {
        db.close();
    });

    it('should map names in SELECT, WHERE and ORDER BY, aliasing a mapped column to its property', () => {
        const fragments = createAdapter().execute(defineQuery({
            fields: ['id', 'displayName', 'realm.displayName'],
            filters: eq('realm.displayName', 'x'),
            sorts: { createdAt: 'DESC' },
        }));

        expect(fragments.columns).toEqual([
            '`users`.`id`',
            '`users`.`display_name` as `displayName`',
            '`r5_realm`.`display_name` as `displayName`',
        ]);
        expect(fragments.where).toEqual('lower(`r5_realm`.`display_name`) = lower(?)');
        expect(fragments.orderBy).toEqual(['`users`.`created_at` DESC']);
    });

    it('should read rows keyed by property names', async () => {
        const records = await execute(db, defineQuery({
            fields: ['id', 'displayName'],
            filters: eq('displayName', 'b'),
            sorts: { createdAt: 'DESC' },
        }));

        expect(records).toEqual([{ id: 3, displayName: 'b' }, { id: 2, displayName: 'b' }]);
    });

    it('should load a key requiring a mapped column, appended or picked', async () => {
        const query = defineQuery({ fields: ['id', 'realmLabel'], sorts: { id: 'ASC' } });

        expect(createAdapter().execute(query).columns).toEqual([
            '`users`.`id`',
            '`users`.`realm_id` as `realmId`',
        ]);
        expect(await execute(db, query)).toEqual([
            { id: 1, realmLabel: 'realm-1' },
            { id: 2, realmLabel: 'realm-2' },
            { id: 3, realmLabel: 'realm-2' },
        ]);

        const picked = defineQuery({ fields: ['id', 'realmId', 'realmLabel'], filters: eq('id', 1) });

        expect(createAdapter().execute(picked).columns).toEqual([
            '`users`.`id`',
            '`users`.`realm_id` as `realmId`',
        ]);
        expect(await execute(db, picked)).toEqual([{
            id: 1,
            realmId: 1,
            realmLabel: 'realm-1',
        }]);
    });

    it('should refuse a key load needing a mapped column of a level read without a fieldset', () => {
        expect(() => createAdapter().execute(defineQuery({})))
            .toThrow(expect.objectContaining({ feature: 'key-load:mapped-column' }));
    });

    it('should refuse an unqualified sort an alias of a selected column would shadow', () => {
        const swap = (name: string) => ({ first: 'second', second: 'first' } as Record<string, string>)[name] ?? name;
        const query = defineQuery({ fields: ['first', 'second'], sorts: { first: 'ASC' } });

        expect(() => createMappingAdapter(swap, sqlite).execute(query))
            .toThrow(expect.objectContaining({ feature: 'sorts:alias-shadow' }));

        // qualified columns, or no alias of that name: no shadowing.
        expect(createMappingAdapter(swap, { ...sqlite, rootAlias: 'users' }).execute(query).orderBy)
            .toEqual(['`users`.`second` ASC']);
        expect(createMappingAdapter(toSnakeCase, sqlite).execute(defineQuery({
            fields: ['id', 'createdAt'],
            sorts: { createdAt: 'DESC' },
        }))).toMatchObject({
            columns: ['`id`', '`created_at` as `createdAt`'],
            orderBy: ['`created_at` DESC'],
        });
    });
});
