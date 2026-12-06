/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ConditionPlan,
    ICondition,
    IQuery,
    KeyLoadRequest,
    KeyResolverMap,
    ObjectLiteral,
    SchemaKey,
} from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    defineQuery,
    defineSchema,
    eq,
    inArray,
    ne,
    nin,
    not,
    startsWith,
} from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import Database from 'better-sqlite3';
import type {
    SqlKeyContext,
    SqlKeyFragment,
    SqlKeyLoad,
    SqlKeyResolver,
} from '../../src';
import {
    Adapter,
    buildRelationAlias,
    keyTableResolver,
    sqlite,
} from '../../src';
import type { WeatherService } from '../../../adapter-memory/test/data/custom-key-resolvers';
import { createKeyResolverParitySchema, keyResolverParityData } from '../../../adapter-memory/test/data/key-resolver-parity';
import {
    buildKeyConditionQuery,
    createKeyConditionResolvers,
    expectKeyConditionRefusal,
    keyConditionCases,
} from '../../../adapter-memory/test/data/key-conditions';
import { describeMatrix, matrixSettings } from '../../../adapter-memory/test/data/key-resolver-matrix';
import {
    buildCustomKeyResolverQuery,
    contactKey,
    createCustomKeyResolverSchema,
    createCustomKeyResolvers,
    createDeclaredKeyResolvers,
    createRemoteKeys,
    createWeatherService,
    customKeyResolverCases,
    customKeyResolverData,
    expectCustomKeyRefusal,
    projectCustomKeyRecords,
    temperatureOf,
} from '../../../adapter-memory/test/data/custom-key-resolvers';

// -----------------------------------------------------------

const COLUMNS : Record<string, string[]> = {
    users: ['id', 'email', 'realm_id'],
    items: ['id', 'title', 'user_id'],
};

/**
 * The table of a relation path of each root (the only one the cases
 * reach is `user` of an item, joined on `user_id`).
 */
const RELATIONS : Record<string, { table: string, on: string }> = { user: { table: 'users', on: 'user_id' } };

function createDatabase() : Database.Database {
    const db = new Database(':memory:');

    db.exec(`
        create table realms (id integer primary key, name text not null);
        create table users (id integer primary key, email text not null, realm_id integer);
        create table items (id integer primary key, title text not null, user_id integer not null);
        create table user_settings (id integer primary key, user_id integer, kind text, name text, value text);
    `);

    const insertRealm = db.prepare('insert into realms values (?, ?)');
    const insertUser = db.prepare('insert into users values (?, ?, ?)');
    const insertItem = db.prepare('insert into items values (?, ?, ?)');
    const insertSetting = db.prepare('insert into user_settings values (?, ?, ?, ?, ?)');

    keyResolverParityData.realms.forEach((realm) => insertRealm.run(realm.id, realm.name));
    customKeyResolverData.users.forEach((user) => insertUser.run(user.id, user.email, user.realm_id));
    customKeyResolverData.items.forEach((item) => insertItem.run(item.id, item.title, item.user_id));
    keyResolverParityData.user_settings.forEach((row) => insertSetting.run(row.id, row.user_id, row.kind, row.name, row.value));

    return db;
}

/**
 * The caller's side of plain SQL: assemble the statement from the
 * fragments (a path picking no column of its own reads every column,
 * an included relation too), nest the joined relation, then run the
 * loads the way the docs show it.
 */
async function execute(
    db: Database.Database,
    root: 'users' | 'items',
    query: IQuery,
    keyResolvers: KeyResolverMap<SqlKeyResolver>,
    registration = createCustomKeyResolverSchema(root),
) : Promise<ObjectLiteral[]> {
    const adapter = new Adapter({
        ...sqlite,
        rootAlias: root,
        keyResolvers,
        ...registration,
    });
    const fragments = adapter.execute(query);
    const aliasOf = (path: string) => (path ? buildRelationAlias(path) : root);
    const tableOf = (path: string) => (path ? RELATIONS[path]!.table : root);
    const pathOf = (alias: string) => (alias === root ? '' : fragments.relations.find((path) => aliasOf(path) === alias)!);
    const select : { path: string, column: string }[] = fragments.columns.map((column) => {
        const [alias, name] = column.split('.').map((part) => part.replace(/`/g, '')) as [string, string];

        return { path: pathOf(alias), column: name };
    });

    for (const path of ['', ...query.relations.value.map((relation) => relation.name)]) {
        const picked = path === '' ? fragments.columns.length > 0 : select.some((item) => item.path === path);

        if (!picked) {
            for (const column of COLUMNS[tableOf(path)]!) {
                select.push({ path, column });
            }
        }
    }

    const joins = fragments.relations.map((path) => `left join ${RELATIONS[path]!.table} \`${aliasOf(path)}\` ` +
        `on \`${aliasOf(path)}\`.\`id\` = \`${root}\`.\`${RELATIONS[path]!.on}\``);
    const sql = `select ${select.map((item, index) => `\`${aliasOf(item.path)}\`.\`${item.column}\` as c${index}`).join(', ')} ` +
        `from ${root} \`${root}\` ${joins.join(' ')}` +
        `${fragments.where ? ` where ${fragments.where}` : ''}` +
        `${fragments.orderBy.length > 0 ? ` order by ${fragments.orderBy.join(', ')}` : ''}`;

    const records = (db.prepare(sql).all(...fragments.params as unknown[]) as ObjectLiteral[]).map((row) => {
        const record : ObjectLiteral = {};

        select.forEach((item, index) => {
            if (item.path === '') {
                record[item.column] = row[`c${index}`];

                return;
            }

            record[item.path] = record[item.path] || {};
            record[item.path][item.column] = row[`c${index}`];
        });

        return record;
    });

    const run = (statement: { sql: string, params: unknown[] }) => db.prepare(statement.sql).all(...statement.params) as ObjectLiteral[];

    for (const load of fragments.loads || []) {
        const referenceIds = load.referenceIds(records);

        await load.merge(records, load.fetch ? load.fetch(referenceIds) : run(load.build(referenceIds)));
    }

    return records;
}

/**
 * The joins of the relation paths the key condition cases reach: the
 * table of each relation and its join on the parent's alias.
 */
const JOINS : Record<string, Record<string, { table: string, on: (alias: string, parent: string) => string }>> = {
    users: { realm: { table: 'realms', on: (alias, parent) => `\`${alias}\`.\`id\` = \`${parent}\`.\`realm_id\`` } },
    realms: { users: { table: 'users', on: (alias, parent) => `\`${alias}\`.\`realm_id\` = \`${parent}\`.\`id\`` } },
    items: { user: { table: 'users', on: (alias, parent) => `\`${alias}\`.\`id\` = \`${parent}\`.\`user_id\`` } },
};

/**
 * The ids of the root records a filter matches, the caller joining
 * every relation path the fragments name (a to-many join repeats a
 * root row, so the ids are distinct).
 */
function executeIds(
    db: Database.Database,
    root: 'users' | 'items',
    query: IQuery,
    keyResolvers: KeyResolverMap<SqlKeyResolver>,
    caseSensitive?: string[],
) : number[] {
    const adapter = new Adapter({
        ...sqlite,
        rootAlias: root,
        keyResolvers,
        ...createKeyResolverParitySchema(root),
    });
    const fragments = adapter.execute(query, caseSensitive ? { caseSensitive } : {});
    const tables = new Map<string, string>([['', root]]);
    const joins = [...fragments.relations].sort((a, b) => a.length - b.length).map((path) => {
        const index = path.lastIndexOf('.');
        const parent = index === -1 ? '' : path.substring(0, index);
        const join = JOINS[tables.get(parent)!]![path.substring(index + 1)]!;

        tables.set(path, join.table);

        return `left join ${join.table} \`${buildRelationAlias(path)}\` on ${join.on(buildRelationAlias(path), parent ? buildRelationAlias(parent) : root)}`;
    });
    const sql = `select distinct \`${root}\`.\`id\` as id from ${root} \`${root}\` ${joins.join(' ')}` +
        `${fragments.where ? ` where ${fragments.where}` : ''} order by \`${root}\`.\`id\``;

    return (db.prepare(sql).all(...fragments.params as unknown[]) as { id: number }[]).map((row) => row.id);
}

// -----------------------------------------------------------

/**
 * The computed key of the docs (guide/key-resolvers.md, "Writing a custom
 * resolver"), verbatim: its filter must render every operator it accepts
 * safely.
 */
function readEmail(value: unknown, caseFold: boolean) : string | undefined {
    const text = typeof value === 'string' ? value : '';
    const head = text.substring(0, 'mailto:'.length);

    return (caseFold ? head.toLowerCase() : head) === 'mailto:' ?
        text.substring(head.length) :
        undefined;
}

const docsContact : SqlKeyResolver = {
    has: (key: SchemaKey) => key.name === 'contact',
    filter: (key: SchemaKey, plan: ConditionPlan, { filters, path }: SqlKeyContext) : SqlKeyFragment => {
        // the email of the records the key belongs to: the root, or a
        // joined relation (`buildField` registers the join)
        const field = filters.buildField(path ? `${path}.email` : 'email');

        // eq and ne with null arrive as a `null-check` plan. `email` is
        // NOT NULL: it is null only on a related record the join misses,
        // whose contact is null too
        if (plan.kind === 'null-check') {
            return [`${field} is ${plan.negated ? 'not ' : ''}null`, []];
        }

        // eq and ne arrive as a `compare` plan, in and nin as `one-of`;
        // `negated` marks ne, nin and a not() around them
        let values : unknown[];

        if (plan.kind === 'compare' && plan.op === 'eq') {
            values = [plan.value];
        } else if (plan.kind === 'one-of') {
            values = plan.values;
        } else {
            throw AdapterError.operatorUnsupported(plan.kind === 'compare' ? plan.op : plan.kind, key.name);
        }

        const emails = values
            .map((value) => readEmail(value, plan.caseFold))
            .filter((email) => typeof email !== 'undefined');
        const fold = (input: string) => (plan.caseFold ? filters.caseFold(input) : input);

        // no `mailto:` operand: the leaf matches no record
        const sql = emails.length > 0 ?
            `${fold(field)} in (${filters.buildParamsPlaceholders(emails).map(fold).join(', ')})` :
            '1 = 0';

        // the null-inclusive complement: a related record the join
        // misses matches, where not (<leaf>) would drop it
        return [plan.negated ? `case when ${sql} then 1 else 0 end = 0` : sql, emails];
    },
    // read when the fieldset names it, or reads the records without a
    // fieldset, unless it excludes it
    planLoads: (request: KeyLoadRequest) : SqlKeyLoad[] => {
        const excluded = request.keys.some((key) => key.excluded);
        const read = request.keys.length > 0 || request.whole;

        return read && !excluded ? [{ requires: ['email'] }] : [];
    },
    mount: (entities: ObjectLiteral[]) => {
        for (const entity of entities) {
            entity.contact = `mailto:${entity.email}`;
        }
    },
};

describe('custom key resolvers (sql)', () => {
    const db = createDatabase();

    afterAll(() => {
        db.close();
    });

    it.each(customKeyResolverCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
        const service = createWeatherService();
        // A, B and C declared on the schema, E in the adapter's map.
        const { keyResolvers, ...registration } = createDeclaredKeyResolvers(item.root, service);
        const run = () => execute(db, item.root, buildCustomKeyResolverQuery(item.input), keyResolvers, registration);

        if (!Array.isArray(item.expected)) {
            await expectCustomKeyRefusal(run, item.expected);

            return;
        }

        expect(projectCustomKeyRecords(await run(), item.root)).toEqual(item.expected);
        expect(service.sortedCalls()).toEqual(item.calls ?? []);
    });

    describe('the condition a key filter answers', () => {
        it.each(keyConditionCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
            const run = () => executeIds(db, item.root, buildKeyConditionQuery(item), createKeyConditionResolvers(), item.caseSensitive);

            if (item.skipSql) {
                return;
            }

            if (!Array.isArray(item.expected)) {
                await expectKeyConditionRefusal(run, item.expected);

                return;
            }

            expect(run()).toEqual(item.expected);
        });

        it('declares only a portable resolver on a schema: a storage resolver is a type error', () => {
            const table = keyTableResolver({
                table: 'user_settings',
                foreignKey: 'user_id',
                keys: ['locale'],
            });

            // @ts-expect-error a storage resolver renders fragments of one backend
            expect(defineSchema({ name: 'user', keyResolvers: [table] }).keyResolvers).toEqual([table]);
            expect(defineSchema({ name: 'user', keyResolvers: [contactKey] }).keyResolvers).toEqual([contactKey]);
        });

        it('refuses a fragment that is no statement and its parameters', () => {
            const broken : SqlKeyResolver = {
                has: (key: SchemaKey) => key.name === 'contact',
                filter: () => 'email = 1' as never,
                planLoads: () => [],
                mount: () => undefined,
            };

            expect(() => executeIds(db, 'users', defineQuery({ filters: eq('contact', 'x') }), { user: [broken] }))
                .toThrow(expect.objectContaining({ feature: 'filters:key-resolver-fragment', issues: [] }));
        });
    });

    const primaryKey = 'plain SQL knows no primary key: a level narrowed to a load reading and requiring nothing ' +
        'is refused with key-load:primary-key (asserted below)';

    describeMatrix(async (shape, kind, resolver) => {
        const keyResolver = resolver || keyTableResolver({
            ...matrixSettings,
            table: 'user_settings',
            foreignKey: 'user_id',
        });
        const records = await execute(db, shape.root, buildCustomKeyResolverQuery(shape.input(kind)), { user: [keyResolver] });

        return projectCustomKeyRecords(records, shape.root);
    }, [
        {
            shape: 'base',
            reason: 'the caller assembles the select from the fragments: there is no selection of its own to narrow',
        },
        {
            shape: 'whole-relation',
            reason: 'plain SQL knows a relation by a dotted field or an include only: a bare `user` is a column of the root',
        },
        {
            shape: 'key',
            kind: 'read-less',
            reason: primaryKey,
        },
        {
            shape: 'narrowed-include',
            kind: 'read-less',
            reason: primaryKey,
        },
        {
            shape: 'relation-key',
            kind: 'read-less',
            reason: primaryKey,
        },
    ]);

    it('refuses a level narrowed to a key reading and requiring nothing: plain SQL knows no primary key', () => {
        const primaryKey = expect.objectContaining({ feature: 'key-load:primary-key' });
        const users = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            keyResolvers: createCustomKeyResolvers(createWeatherService()),
            ...createCustomKeyResolverSchema('users'),
        });
        const items = new Adapter({
            ...sqlite,
            rootAlias: 'items',
            keyResolvers: createCustomKeyResolvers(createWeatherService()),
            ...createCustomKeyResolverSchema('items'),
        });

        expect(() => users.execute(defineQuery({ fields: ['revision'] }))).toThrow(primaryKey);
        expect(() => items.execute(defineQuery({ fields: ['id', 'user.revision'] }))).toThrow(primaryKey);
        // a column of a relation is no column of the root.
        expect(() => users.execute(defineQuery({ fields: ['revision', 'realm.name'] }))).toThrow(primaryKey);
        // a column of the level selected on its own is enough.
        expect(users.execute(defineQuery({ fields: ['email', 'revision'] })).columns).toEqual(['`users`.`email`']);
    });

    it('renders every operator the computed key of the docs accepts, refusing the others', async () => {
        const ids = async (filters: ICondition) => (await execute(db, 'users', defineQuery({ fields: ['id'], filters }), { user: [docsContact] }))
            .map((record) => record.id);

        expect(await ids(eq('contact', 'mailto:2@example.com'))).toEqual([2]);
        expect(await ids(ne('contact', 'mailto:2@example.com'))).toEqual([1, 3, 4]);
        expect(await ids(not(eq('contact', 'mailto:2@example.com')))).toEqual([1, 3, 4]);
        expect(await ids(inArray('contact', ['mailto:1@example.com', 'MAILTO:3@example.com']))).toEqual([1, 3]);
        expect(await ids(nin('contact', ['mailto:1@example.com', 'mailto:3@example.com']))).toEqual([2, 4]);
        // an operand naming no email matches no record, its negation every one.
        expect(await ids(eq('contact', 'tel:1'))).toEqual([]);
        expect(await ids(ne('contact', 'tel:1'))).toEqual([1, 2, 3, 4]);
        // a computed contact is never null.
        expect(await ids(eq('contact', null))).toEqual([]);
        expect(await ids(ne('contact', null))).toEqual([1, 2, 3, 4]);

        await expect(ids(startsWith('contact', 'mailto:')))
            .rejects.toMatchObject({ code: ErrorCode.OPERATOR_UNSUPPORTED });

        const output = await execute(db, 'users', defineQuery({ fields: ['id', 'contact'], filters: eq('id', 1) }), { user: [docsContact] });

        expect(output).toEqual([{ id: 1, contact: 'mailto:1@example.com' }]);
    });

    it('renders the computed key of the docs on a relation path, an absent related record reading null', () => {
        const ids = (filters: ICondition) => executeIds(db, 'users', defineQuery({ filters }), { user: [docsContact] });

        // the members of each user's realm; the user 2 has none.
        expect(ids(eq('realm.users.contact', 'mailto:1@example.com'))).toEqual([1, 4]);
        expect(ids(ne('realm.users.contact', 'mailto:1@example.com'))).toEqual([1, 2, 3, 4]);
        expect(ids(eq('realm.users.contact', null))).toEqual([2]);
        expect(ids(ne('realm.users.contact', null))).toEqual([1, 3, 4]);
        expect(ids(nin('realm.users.contact', ['mailto:1@example.com', 'mailto:4@example.com']))).toEqual([2, 3]);
    });

    it('selects the columns a load requires, the reference of a fetch included', () => {
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            keyResolvers: createCustomKeyResolvers(createWeatherService()),
            ...createCustomKeyResolverSchema('users'),
        });

        expect(adapter.execute(defineQuery({ fields: ['realm_id', 'temperature', 'display'] })).columns)
            .toEqual(['`users`.`realm_id`', '`users`.`id`', '`users`.`email`']);
    });

    it('hands a load without a read no statement and no rows', async () => {
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            keyResolvers: createCustomKeyResolvers(createWeatherService()),
            ...createCustomKeyResolverSchema('users'),
        });
        const [load] = adapter.execute(defineQuery({ fields: ['id', 'contact'] })).loads!;
        const records : ObjectLiteral[] = [{ id: 1, email: 'a@x' }];

        expect(load!.build).toBeUndefined();
        expect(load!.referenceIds(records)).toEqual([]);

        await load!.merge(records, load!.fetch!([]));

        expect(records).toEqual([{ id: 1, contact: 'mailto:a@x' }]);
    });

    it('skips the fetch of a load without references', async () => {
        const service = createWeatherService();
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            keyResolvers: createCustomKeyResolvers(service),
            ...createCustomKeyResolverSchema('users'),
        });
        const [load] = adapter.execute(defineQuery({ fields: ['email', 'temperature'] })).loads!;
        const records : ObjectLiteral[] = [{ email: '1@example.com', id: null }];

        expect(load!.referenceIds(records)).toEqual([]);

        await load!.merge(records, load!.fetch!(load!.referenceIds(records)));

        expect(service.calls).toEqual([]);
        expect(records).toEqual([{ email: '1@example.com', temperature: null }]);
    });

    it('merges the rows a synchronous fetch answers synchronously', () => {
        const resolver : SqlKeyResolver = {
            has: (key) => key.name === 'code',
            planLoads: (request) => (request.keys.length > 0 ? [{
                reference: 'id',
                fetch: (ids: unknown[]) => ids.map((id) => ({ user_id: id, code: `c${String(id)}` })),
            }] : []),
            mount: (entities, { rows, referenceOf }) => {
                for (const entity of entities) {
                    entity.code = rows.find((row) => row.user_id === referenceOf(entity))?.code ?? null;
                }
            },
        };
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            keyResolvers: { user: [resolver] },
            schema: 'user',
        });
        const [load] = adapter.execute(defineQuery({ fields: ['email', 'code'] })).loads!;
        const records : ObjectLiteral[] = [{ email: '1@example.com', id: 1 }];

        expect(load!.merge(records, load!.fetch!(load!.referenceIds(records)))).toBeUndefined();
        expect(records).toEqual([{ email: '1@example.com', code: 'c1' }]);
    });

    it('drops the appended keys when a fetch throws synchronously', async () => {
        const resolver : SqlKeyResolver = {
            has: (key) => key.name === 'code',
            planLoads: (request) => (request.keys.length > 0 ? [{
                reference: 'id',
                fetch: () : ObjectLiteral[] => {
                    throw new Error('remote down');
                },
            }] : []),
            mount: () => undefined,
        };
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            keyResolvers: { user: [resolver] },
            schema: 'user',
        });
        const [load] = adapter.execute(defineQuery({ fields: ['email', 'code'] })).loads!;
        const records : ObjectLiteral[] = [{ email: '1@example.com', id: 1 }];

        // the loop of the docs: the failed read reaches merge.
        await expect(async () => load!.merge(records, load!.fetch!(load!.referenceIds(records))))
            .rejects.toThrow('remote down');
        expect(records).toEqual([{ email: '1@example.com' }]);
    });

    it('leaks no appended key when the loop merges its loads at once', async () => {
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            keyResolvers: createCustomKeyResolvers(createWeatherService()),
            ...createCustomKeyResolverSchema('users'),
        });
        const { loads } = adapter.execute(defineQuery({ fields: ['email', 'temperature', 'weather.humidity'] }));
        const records : ObjectLiteral[] = [{ email: '1@example.com', id: 1 }];
        const merges : unknown[] = [];
        const mergeAll = () => {
            for (const load of loads!) {
                merges.push(load.merge(records, load.fetch!(load.referenceIds(records))));
            }
        };

        // the second merge is refused while the first one's rows are pending.
        expect(mergeAll).toThrow(expect.objectContaining({ feature: 'key-load:overlap' }));

        await Promise.all(merges);

        expect(records).toEqual([{ email: '1@example.com', temperature: temperatureOf(1) }]);
    });

    // a column of a relation, and a name with an escaped dot, which no
    // column of the records spells.
    it.each<[string, string, SqlKeyLoad]>([
        ['key-load:reference', 'realm.id', {
            reference: 'realm.id',
            fetch: () => [],
        }],
        ['key-load:requires', 'realm.name', { requires: ['realm.name'] }],
        ['key-load:reference', 'a\\.b', {
            reference: 'a\\.b',
            fetch: () => [],
        }],
        ['key-load:requires', 'a\\.b', { requires: ['a\\.b'] }],
    ])('refuses a load reading no plain column of its records when it is planned (%s, %s)', (feature, _key, load) => {
        const resolver : SqlKeyResolver = {
            has: (key) => key.name === 'label',
            planLoads: () => [load],
            mount: () => undefined,
        };
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            keyResolvers: { user: [resolver] },
            schema: 'user',
        });

        expect(() => adapter.execute(defineQuery({ fields: ['id', 'label'] })))
            .toThrow(expect.objectContaining({ feature, issues: [] }));
    });

    it('mounts onto a record two records share, and again in a repeated loop, leaving no appended key', async () => {
        const service = createWeatherService();
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'items',
            keyResolvers: createCustomKeyResolvers(service),
            ...createCustomKeyResolverSchema('items'),
        });
        const { loads } = adapter.execute(defineQuery({ fields: ['id', 'user.temperature', 'user.contact'] }));
        // one user nested under two items, as an identity map hydrates it.
        const shared : ObjectLiteral = { id: 1, email: '1@example.com' };
        const records : ObjectLiteral[] = [{ id: 1, user: shared }, { id: 2, user: shared }];
        const loop = async () => {
            for (const load of loads || []) {
                await load.merge(records, load.fetch!(load.referenceIds(records)));
            }
        };

        await loop();

        expect(shared).toEqual({ temperature: temperatureOf(1), contact: 'mailto:1@example.com' });

        // the same page again: every load reads its references and columns.
        await loop();

        expect(records).toEqual([
            { id: 1, user: { temperature: temperatureOf(1), contact: 'mailto:1@example.com' } },
            { id: 2, user: { temperature: temperatureOf(1), contact: 'mailto:1@example.com' } },
        ]);
        expect(service.calls).toEqual([[1], [1]]);
    });

    it('drops the appended keys from the records when a fetch fails', async () => {
        const failing : WeatherService = {
            ...createWeatherService(),
            read: async () => {
                throw new Error('remote down');
            },
        };
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            keyResolvers: createCustomKeyResolvers(failing),
            ...createCustomKeyResolverSchema('users'),
        });
        const [load] = adapter.execute(defineQuery({ fields: ['email', 'temperature'] })).loads!;
        const records : ObjectLiteral[] = [{ email: '1@example.com', id: 1 }];

        await expect(load!.merge(records, load!.fetch!(load!.referenceIds(records)))).rejects.toThrow('remote down');

        expect(records).toEqual([{ email: '1@example.com' }]);
    });
    it('binds every read to the schema of its query and its own resolvers', () => {
        const service = createWeatherService();
        const temperature = createRemoteKeys(service)[0]!;
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'items',
            keyResolvers: { user: [temperature] },
            ...createCustomKeyResolverSchema('items'),
        });
        const query = defineQuery({ fields: ['id', 'user.temperature', 'user.contact'] });

        // the resolvers of a read serve that read only.
        expect(adapter.execute(query, { keyResolvers: { user: [contactKey] } }).loads!.map((load) => load.names))
            .toEqual([['temperature'], ['contact']]);
        expect(adapter.execute(query).loads!.map((load) => load.names)).toEqual([['temperature']]);

        // a read with resolvers but no schema information is refused as a
        // whole, whatever it names: a server configuration fault.
        expect(() => new Adapter({
            ...sqlite,
            rootAlias: 'items',
            keyResolvers: { user: [temperature] },
        }).execute(defineQuery({ fields: ['id'] })))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:schema', issues: [] }));
        // an empty map registers no resolver.
        expect(new Adapter({
            ...sqlite,
            rootAlias: 'items',
            keyResolvers: {},
        }).execute(query).loads).toBeUndefined();
    });

    it('continues a read with clear: false, the keys the earlier read claimed staying claimed', () => {
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            ...createCustomKeyResolverSchema('users'),
        });

        adapter.execute(defineQuery({ fields: ['id', 'contact'] }), { keyResolvers: { user: [contactKey] } });

        const output = adapter.execute(defineQuery({ fields: ['email'] }), { clear: false });

        expect(output.loads!.map((load) => load.names)).toEqual([['contact']]);
    });

    it('continues a parsed read with its schema, never the adapter\'s, and refuses one across roots', () => {
        const { registry } = createCustomKeyResolverSchema('items');
        const parser = new SimpleParser(registry);
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'users',
            schema: 'item',
            registry,
        });
        const keyResolvers = { user: [contactKey] };

        adapter.execute(parser.parse({ fields: ['id', 'contact'] }, { schema: 'user' }), { keyResolvers });

        expect(adapter.execute(defineQuery({ fields: ['email'] }), { clear: false }).loads!.map((load) => load.names))
            .toEqual([['contact']]);

        // a read without resolvers is continued alike.
        adapter.execute(parser.parse({ fields: ['id'] }, { schema: 'user' }));

        expect(adapter.execute(defineQuery({ fields: ['contact'] }), { clear: false, keyResolvers }).loads!.map((load) => load.names))
            .toEqual([['contact']]);

        // a server fault, not the request's: no issue trace.
        expect(() => adapter.execute(parser.parse({ fields: ['id'] }, { schema: 'item' }), { clear: false }))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:continuation', issues: [] }));
    });
});
