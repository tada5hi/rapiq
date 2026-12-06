/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ConditionPlan,
    GenericKeyResolver,
    ICondition,
    KeyLoadRequest,
    ObjectLiteral,
    SchemaKey,
} from '@rapiq/core';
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
    defineComputedKey,
    defineKeyResolvers,
    defineRemoteKey,
    defineSchema,
    eq,
    isBaseError,
    isObject,
    ne,
    not,
    or,
} from '@rapiq/core';
import { createKeyResolverParitySchema, keyResolverParityData } from './key-resolver-parity';

/**
 * Conformance cases for the keys an application serves without any
 * key-value factory: generic resolvers (`defineComputedKey()`, `defineRemoteKey()`)
 * and a low-level resolver written against the `IKeyResolver` seam.
 * Every adapter suite registers the same keys for the schema `user`,
 * so they serve every user record a query reaches (the root of a
 * `users` query, `user` of an `items` query): A, B and C declared on
 * the schema and E in the adapter's map for the cases
 * ({@link createDeclaredKeyResolvers}), all in the map for the runners
 * ({@link createCustomKeyResolvers}). It runs each case against its
 * engine over {@link customKeyResolverData}
 * and compares the records, after {@link projectCustomKeyRecords}, with
 * `expected`:
 *
 * - A `temperature`: a value of a remote service per user, read in one
 *   batched call per relation path (remote, flat).
 * - C `weather.*`: a map per user (`temperature`, `humidity`) from one
 *   remote response (remote, wildcard prefix).
 * - B `contact` (`mailto:<email>`), `display.*` (`contact`, `label` as
 *   `#<id>`) and `isMaster` (whether the user's realm is 1, null without
 *   one): computed from the user's own columns, which the resolver
 *   requires, and filterable by the condition on those columns a leaf
 *   stands for (computed, flat and prefix).
 * - D: the remote keys have no `condition`: a filter on one is refused
 *   with a 400 (`filters:key-resolver`).
 * - E `revision`: the same value on every user, computed from nothing
 *   by a low-level resolver: its load reads no rows and requires no
 *   column.
 *
 * {@link customKeyResolverConditionCases} add field conditions, which
 * the post-fetch pass (`applyFieldConditions`) enforces after the keys
 * are mounted: `@rapiq/adapter-memory` while projecting, the
 * `findMany()` and `findManyAndCount()` runners of the typeorm, prisma
 * and drizzle adapters after `hydrate()`.
 */
export const customKeyResolverData = {
    users: keyResolverParityData.users,
    items: keyResolverParityData.items,
};

/**
 * The schema of the root records of a query and the registry of every
 * schema it reaches (the queries are built by hand, so the adapters take
 * both as options): every resolver of this suite is registered under
 * `user` and serves the root of a users query and `user` of an items
 * query alike.
 */
export const createCustomKeyResolverSchema = createKeyResolverParitySchema;

export const temperatureOf = (id: unknown) => ((Number(id) * 37) % 50) - 10;

export const humidityOf = (id: unknown) => (Number(id) * 13) % 100;

export const contactOf = (email: unknown) => `mailto:${String(email)}`;

export const labelOf = (id: unknown) => `#${String(id)}`;

export const REVISION = 'r7';

/**
 * Whether a user of the realm `realmId` is a master user: null without a
 * realm.
 */
export const masterOf = (realmId: unknown) => (realmId === null || typeof realmId === 'undefined' ? null : Number(realmId) === 1);

// -----------------------------------------------------------

/**
 * The remote service of the A and C keys: one row per requested user
 * id (`user_id`, `temperature`, `humidity`), answered asynchronously.
 * `calls` records the ids of every call.
 */
export function createWeatherService() {
    const calls : unknown[][] = [];

    return {
        calls,
        async read(ids: unknown[]) : Promise<ObjectLiteral[]> {
            calls.push([...ids]);

            await new Promise((resolve) => {
                setTimeout(resolve, 1);
            });

            return ids.map((id) => ({
                user_id: id,
                temperature: temperatureOf(id),
                humidity: humidityOf(id),
            }));
        },
        /**
         * The ids of every call, as sorted numbers: a driver may hand an
         * id back as a string.
         */
        sortedCalls() : number[][] {
            return calls.map((ids) => ids.map(Number).sort((a, b) => a - b));
        },
    };
}

export type WeatherService = ReturnType<typeof createWeatherService>;

/**
 * The handle of a user in the directory of its realm.
 */
export const handleOf = (realmId: unknown, email: unknown) => `${String(email).split('@')[0]}@realm-${Number(realmId)}`;

/**
 * The keys a resolver serves: the flat `names`, or every name below the
 * wildcard `prefix`.
 */
export type CustomKeyServing = {
    names: string[],
    prefix?: string,
};

/**
 * The stored name a requested name reads: the flat name, a name below the
 * prefix, or `*` for the prefix itself (a whole-prefix read).
 */
export function readCustomKeyName(serving: CustomKeyServing, name: string) : string | undefined {
    if (!serving.prefix) {
        return serving.names.includes(name) ? name : undefined;
    }

    if (name === serving.prefix) {
        return '*';
    }

    const head = `${serving.prefix}.`;

    if (!name.startsWith(head)) {
        return undefined;
    }

    const suffix = name.substring(head.length);

    return serving.names.includes(suffix) ? suffix : undefined;
}

/**
 * The names a resolver mounts for the records at one relation path, by
 * the rules every adapter shares: records read without a fieldset read
 * every flat name (never a prefix), a fieldset the names it requests (a
 * whole prefix every name below it), minus the excluded names. Empty
 * when nothing loads there.
 */
export function selectCustomKeyRead(request: KeyLoadRequest, serving: CustomKeyServing) : string[] {
    const names = new Set<string>();
    const excluded = new Set<string>();

    for (const key of request.keys) {
        const name = readCustomKeyName(serving, key.name);

        if (!name) {
            continue;
        }

        (name === '*' ? serving.names : [name]).forEach((item) => (key.excluded ? excluded : names).add(item));
    }

    if (!serving.prefix && request.whole) {
        serving.names.forEach((name) => names.add(name));
    }

    return [...names.difference(excluded)];
}

/**
 * Write the values of a read onto `entity`: each flat name (`null`
 * without a value), or a map of the names under the prefix.
 */
export function writeCustomKeys(
    entity: ObjectLiteral,
    serving: CustomKeyServing,
    names: string[],
    values: ObjectLiteral | undefined,
) : void {
    const picked = Object.fromEntries(names.map((name) => [name, values?.[name] ?? null]));

    if (serving.prefix) {
        entity[serving.prefix] = picked;
    } else {
        Object.assign(entity, picked);
    }
}

/**
 * A load naming the keys it mounts.
 */
export type CustomKeyLoad = {
    names: string[],
    reference?: string | string[],
    requires?: string[],
    fetch?(referenceIds: unknown[]): Promise<ObjectLiteral[]>,
};

/**
 * What every adapter hands to the mount of a load, as far as the
 * resolvers of this suite read it.
 */
export type CustomKeyLoaded = {
    load: unknown,
    rows: ObjectLiteral[],
    referenceOf: (record: ObjectLiteral) => unknown,
};

/**
 * A key resolver written against the seam alone, the same object on all
 * five adapters: registered under a schema, it serves `serving` on its
 * records wherever a query reaches them, plans one load per relation
 * path by the shared rules ({@link selectCustomKeyRead}) with the
 * members `load` adds (a reference and a fetch, the columns it
 * requires), and mounts the values `valuesOf` reads for an entity. It
 * uses no context and has no `filter`: a filter on one of its keys is
 * refused (D).
 */
export class SeamKeys {
    constructor(
        readonly serving: CustomKeyServing,
        readonly load: Omit<CustomKeyLoad, 'names'>,
        readonly valuesOf: (entity: ObjectLiteral, loaded: CustomKeyLoaded) => ObjectLiteral | undefined,
    ) {}

    has(key: SchemaKey) : boolean {
        return !!readCustomKeyName(this.serving, key.name);
    }

    planLoads(request: KeyLoadRequest) : CustomKeyLoad[] {
        const names = selectCustomKeyRead(request, this.serving);

        return names.length > 0 ? [{ ...this.load, names }] : [];
    }

    mount(entities: ObjectLiteral[], loaded: CustomKeyLoaded) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, (loaded.load as CustomKeyLoad).names, this.valuesOf(entity, loaded));
        }
    }
}

/**
 * A and C: values of the remote `service`, read by one `fetch` per
 * relation path for the ids of its records (the primary key, selected
 * for the read and dropped again), a map of a user's weather for C. A
 * remote value is only known after the records were read, so no filter
 * reads it (D).
 */
export function createRemoteKeys(service: WeatherService) : GenericKeyResolver[] {
    return [
        defineRemoteKey({
            name: 'temperature',
            fetch: async (ids) => new Map((await service.read(ids)).map((row) => [row.user_id, row.temperature])),
        }),
        defineRemoteKey({
            name: 'weather.*',
            fetch: async (ids) => new Map((await service.read(ids)).map((row) => [
                row.user_id,
                { temperature: row.temperature, humidity: row.humidity },
            ])),
        }),
    ];
}

/**
 * The condition a filter leaf on a contact (`mailto:<email>`) stands
 * for: the email it names, compared like a filter on it, no record
 * (an empty `or()`) for an operand naming none; every record (an empty
 * `and()`) for a prefix of `mailto:`. Every other leaf is unsupported.
 */
function filterContact(plan: ConditionPlan) : ICondition | undefined {
    if (plan.kind === 'match' && plan.pattern.mode === 'starts') {
        const text = plan.ignoreCase ? plan.pattern.text.toLowerCase() : plan.pattern.text;

        return 'mailto:'.startsWith(text) ? and() : undefined;
    }

    if (plan.kind !== 'compare' || plan.op !== 'eq' || typeof plan.value !== 'string') {
        return undefined;
    }

    const head = plan.value.substring(0, 'mailto:'.length);
    const named = plan.caseFold ? head.toLowerCase() === 'mailto:' : head === 'mailto:';

    return named ? eq('email', plan.value.substring(head.length)) : or();
}

/**
 * B `contact`: the user's email as a `mailto:` link.
 */
export const contactKey = defineComputedKey({
    name: 'contact',
    requires: ['email'],
    compute: (record) => contactOf(record.email),
    condition: filterContact,
});

/**
 * B `display.*`: the user's contact and label, a map.
 */
export const displayKey = defineComputedKey({
    name: 'display.*',
    requires: ['email', 'id'],
    compute: (record) => computeContactValues(record),
    condition: (plan) => ('field' in plan && plan.field === 'display.contact' ? filterContact(plan) : undefined),
});

/**
 * B `isMaster`: whether the user's realm is the realm 1, null without a
 * realm; a filter on it stands for a condition on `realm_id`.
 */
export const masterKey = defineComputedKey({
    name: 'isMaster',
    requires: ['realm_id'],
    compute: (record) => masterOf(record.realm_id),
    condition: (plan) => {
        if (plan.kind === 'null-check') {
            return eq('realm_id', null);
        }

        if (plan.kind !== 'compare' || plan.op !== 'eq' || typeof plan.value !== 'boolean') {
            return undefined;
        }

        return plan.value ?
            eq('realm_id', 1) :
            and(ne('realm_id', 1), ne('realm_id', null));
    },
});

/**
 * E `revision`: a low-level resolver of a constant.
 */
export const createRevisionKeys = () => new SeamKeys({ names: ['revision'] }, {}, () => ({ revision: REVISION }));

/**
 * The keys of every user record, the same map on all five adapters.
 */
export function createCustomKeyResolvers(service: WeatherService) {
    return defineKeyResolvers({
        user: [
            ...createRemoteKeys(service),
            contactKey,
            displayKey,
            masterKey,
            createRevisionKeys(),
        ],
    });
}

/**
 * The same keys registered the other way: A, B and C, generic,
 * declared on the `user` schema (`defineSchema({ keyResolvers })`), and
 * only E in the adapter's map. The schema of the root records and the
 * registry, as {@link createCustomKeyResolverSchema}, and the map.
 */
export function createDeclaredKeyResolvers(root: CustomKeyResolverCase['root'], service: WeatherService) {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        keyResolvers: [...createRemoteKeys(service), contactKey, displayKey, masterKey],
    }));
    registry.add(defineSchema({ name: 'realm', schemaMapping: { users: 'user' } }));
    registry.add(defineSchema({ name: 'item' }));

    return {
        schema: root === 'users' ? 'user' : 'item',
        registry,
        keyResolvers: defineKeyResolvers({ user: [createRevisionKeys()] }),
    };
}

/**
 * The values of the computed keys of a user record.
 */
export function computeContactValues(record: ObjectLiteral) : ObjectLiteral {
    return { contact: contactOf(record.email), label: labelOf(record.id) };
}

// -----------------------------------------------------------

export type CustomKeyResolverCase = {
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
         * The condition and the name suffix condition of a field of
         * `fields`, by its name.
         */
        conditions?: Record<string, { condition?: ICondition, nameSuffixCondition?: ICondition }>,
        filters?: ICondition,
    },
    /**
     * The records the query answers, or the refusal it is answered with
     * (an `AdapterError` of `feature`, traced at `path`: a 400).
     */
    expected: ObjectLiteral[] | { feature: string, path: string[] },
    /**
     * The user ids of every call of the remote service (sorted).
     */
    calls?: number[][],
};

const { users, items } = customKeyResolverData;

const userOf = (item: typeof items[number]) => users.find((user) => user.id === item.user_id)!;

const ALL_USERS = [[1, 2, 3, 4]];

export const customKeyResolverCases : CustomKeyResolverCase[] = [
    {
        id: 'A2',
        label: 'no fieldset: the closed set of every flat key (A, B, E), never a prefix (C)',
        root: 'users',
        input: {},
        expected: users.map((user) => ({
            ...user,
            temperature: temperatureOf(user.id),
            contact: contactOf(user.email),
            isMaster: masterOf(user.realm_id),
            revision: REVISION,
        })),
        calls: ALL_USERS,
    },
    {
        id: 'A4',
        label: 'an included relation without a fieldset: the closed set of every flat key (A, B, E)',
        root: 'items',
        input: { relations: ['user'] },
        expected: items.map((item) => ({
            ...item,
            user: {
                ...userOf(item),
                temperature: temperatureOf(item.user_id),
                contact: contactOf(userOf(item).email),
                isMaster: masterOf(userOf(item).realm_id),
                revision: REVISION,
            },
        })),
        calls: ALL_USERS,
    },
    {
        id: 'C1',
        label: 'C remote prefix on the root, read whole',
        root: 'users',
        input: { fields: ['id', 'weather'] },
        expected: users.map((user) => ({ id: user.id, weather: { temperature: temperatureOf(user.id), humidity: humidityOf(user.id) } })),
        calls: ALL_USERS,
    },
    {
        id: 'C2',
        label: 'C remote prefix on the root, one key named',
        root: 'users',
        input: { fields: ['id', 'weather.humidity'] },
        expected: users.map((user) => ({ id: user.id, weather: { humidity: humidityOf(user.id) } })),
        calls: ALL_USERS,
    },
    {
        id: 'C3',
        label: 'C remote prefix on the root, read whole minus an exclusion',
        root: 'users',
        input: { fields: ['id', 'weather', '-weather.temperature'] },
        expected: users.map((user) => ({ id: user.id, weather: { humidity: humidityOf(user.id) } })),
        calls: ALL_USERS,
    },
    {
        id: 'C4',
        label: 'C remote prefix of a joined relation, read whole minus an exclusion',
        root: 'items',
        input: { fields: ['id', 'user.weather', '-user.weather.temperature'] },
        expected: items.map((item) => ({ id: item.id, user: { weather: { humidity: humidityOf(item.user_id) } } })),
        calls: ALL_USERS,
    },
    {
        id: 'C5',
        label: 'C remote prefix of a joined relation, one key named',
        root: 'items',
        input: { fields: ['id', 'user.weather.humidity'] },
        expected: items.map((item) => ({ id: item.id, user: { weather: { humidity: humidityOf(item.user_id) } } })),
        calls: ALL_USERS,
    },
    {
        id: 'B1',
        label: 'B computed key on the root, narrowed: the required column is read and dropped',
        root: 'users',
        input: { fields: ['id', 'contact'] },
        expected: users.map((user) => ({ id: user.id, contact: contactOf(user.email) })),
    },
    {
        id: 'B3',
        label: 'B computed key on the root, filtered',
        root: 'users',
        input: { fields: ['id'], filters: eq('contact', 'mailto:3@example.com') },
        expected: [{ id: 3 }],
    },
    {
        id: 'B4',
        label: 'B computed key of a joined relation, read and filtered',
        root: 'items',
        input: { fields: ['id', 'user.contact'], filters: eq('user.contact', 'mailto:1@example.com') },
        expected: [
            { id: 1, user: { contact: contactOf('1@example.com') } },
            { id: 2, user: { contact: contactOf('1@example.com') } },
        ],
    },
    {
        id: 'B5',
        label: 'B computed prefix of a joined relation, read whole minus an exclusion',
        root: 'items',
        input: { fields: ['id', 'user.display', '-user.display.label'] },
        expected: items.map((item) => ({ id: item.id, user: { display: { contact: contactOf(userOf(item).email) } } })),
    },
    {
        id: 'B6',
        label: 'B computed prefix on the root, read whole',
        root: 'users',
        input: { fields: ['display'] },
        expected: users.map((user) => ({ display: computeContactValues(user) })),
    },
    {
        id: 'B7',
        label: 'B computed prefix of a joined relation, one key named',
        root: 'items',
        input: { fields: ['id', 'user.display.label'] },
        expected: items.map((item) => ({ id: item.id, user: { display: { label: labelOf(item.user_id) } } })),
    },
    {
        id: 'B8',
        label: 'B computed prefix on the root, filtered by a key below it',
        root: 'users',
        input: { fields: ['id'], filters: eq('display.contact', 'mailto:2@example.com') },
        expected: [{ id: 2 }],
    },
    {
        id: 'B9',
        label: 'B computed key of an included relation the fieldset narrows, next to a pick of the column it requires',
        root: 'items',
        input: { relations: ['user'], fields: ['id', 'user.email', 'user.contact'] },
        expected: items.map((item) => ({ id: item.id, user: { email: userOf(item).email, contact: contactOf(userOf(item).email) } })),
    },
    {
        id: 'B10',
        label: 'B computed key on the root, filtered by a negated equality',
        root: 'users',
        input: { fields: ['id'], filters: not(eq('contact', 'mailto:2@example.com')) },
        expected: [{ id: 1 }, { id: 3 }, { id: 4 }],
    },
    {
        id: 'B11',
        label: 'B computed key of a joined relation, filtered by a negated equality',
        root: 'items',
        input: { fields: ['id'], filters: not(eq('user.contact', 'mailto:1@example.com')) },
        expected: [{ id: 3 }, { id: 4 }, { id: 5 }],
    },
    {
        id: 'B12',
        label: 'B computed key on the root, filtered by an equality folding the case of its scheme',
        root: 'users',
        // the email itself in its stored case: sqlite cannot fold an equality.
        input: { fields: ['id'], filters: eq('contact', 'MAILTO:3@example.com') },
        expected: [{ id: 3 }],
    },
    {
        id: 'B13',
        label: 'B computed boolean key read on the root, null without the column it derives from',
        root: 'users',
        input: { fields: ['id', 'isMaster'] },
        expected: users.map((user) => ({ id: user.id, isMaster: masterOf(user.realm_id) })),
    },
    {
        id: 'B14',
        label: 'B computed boolean key on the root, filtered by the condition it stands for',
        root: 'users',
        input: { fields: ['id'], filters: eq('isMaster', true) },
        expected: [{ id: 1 }, { id: 4 }],
    },
    {
        id: 'B15',
        label: 'B computed boolean key on the root, filtered by a negated equality: a null value matches',
        root: 'users',
        input: { fields: ['id'], filters: ne('isMaster', true) },
        expected: [{ id: 2 }, { id: 3 }],
    },
    {
        id: 'B16',
        label: 'B computed boolean key on the root, filtered by a not() around an equality',
        root: 'users',
        input: { fields: ['id'], filters: not(eq('isMaster', false)) },
        expected: [{ id: 1 }, { id: 2 }, { id: 4 }],
    },
    {
        id: 'B17',
        label: 'B computed boolean key on the root, filtered by a null check',
        root: 'users',
        input: { fields: ['id'], filters: eq('isMaster', null) },
        expected: [{ id: 2 }],
    },
    {
        id: 'B18',
        label: 'B computed boolean key of a joined relation, filtered by the condition it stands for',
        root: 'items',
        input: { fields: ['id'], filters: eq('user.isMaster', true) },
        expected: [{ id: 1 }, { id: 2 }, { id: 4 }],
    },
    {
        id: 'B19',
        label: 'B computed boolean key of a joined relation, filtered by a negated equality',
        root: 'items',
        input: { fields: ['id'], filters: ne('user.isMaster', true) },
        expected: [{ id: 3 }, { id: 5 }],
    },
    {
        id: 'B20',
        label: 'B computed key whose condition is an empty or(): an operand naming no email matches no record',
        root: 'users',
        input: { fields: ['id'], filters: eq('contact', 'tel:1') },
        expected: [],
    },
    {
        id: 'B21',
        label: 'B computed key whose condition is an empty or(), negated: every record',
        root: 'users',
        input: { fields: ['id'], filters: ne('contact', 'tel:1') },
        expected: users.map((user) => ({ id: user.id })),
    },
    {
        id: 'X1',
        label: 'A, C and B in one read',
        root: 'users',
        input: { fields: ['id', 'temperature', 'weather.humidity', 'contact'] },
        expected: users.map((user) => ({
            id: user.id,
            temperature: temperatureOf(user.id),
            weather: { humidity: humidityOf(user.id) },
            contact: contactOf(user.email),
        })),
        calls: [[1, 2, 3, 4], [1, 2, 3, 4]],
    },
    {
        id: 'D1',
        label: 'D a filter on a remote key of the root is refused',
        root: 'users',
        input: { filters: eq('temperature', 20) },
        expected: { feature: 'filters:key-resolver', path: ['temperature'] },
    },
    {
        id: 'D2',
        label: 'D a filter on a remote key below a prefix of the root is refused',
        root: 'users',
        input: { filters: eq('weather.humidity', 26) },
        expected: { feature: 'filters:key-resolver', path: ['weather', 'humidity'] },
    },
    {
        id: 'D3',
        label: 'D a filter on a remote key of a joined relation is refused',
        root: 'items',
        input: { filters: eq('user.temperature', 20) },
        expected: { feature: 'filters:key-resolver', path: ['user', 'temperature'] },
    },
    {
        id: 'D4',
        label: 'D a filter on a remote key below a prefix of a joined relation is refused',
        root: 'items',
        input: { filters: eq('user.weather.humidity', 13) },
        expected: { feature: 'filters:key-resolver', path: ['user', 'weather', 'humidity'] },
    },
];

/**
 * Field conditions on the served keys: the post-fetch pass hides a key
 * whose condition fails and the keys below a prefix its name suffix
 * condition fails, after the keys are mounted. A column selected only as
 * an operand is dropped again, also one a load requires.
 */
export const customKeyResolverConditionCases : CustomKeyResolverCase[] = [
    {
        id: 'F1',
        label: 'B computed key with a condition reading the column its load requires',
        root: 'users',
        input: {
            fields: ['id', 'contact'],
            conditions: { contact: { condition: eq('email', '1@example.com') } },
        },
        expected: users.map((user) => (user.id === 1 ?
            { id: user.id, contact: contactOf(user.email) } :
            { id: user.id })),
    },
    {
        id: 'F2',
        label: 'C remote prefix read whole, with a name suffix condition',
        root: 'users',
        input: {
            fields: ['id', 'weather'],
            conditions: { weather: { nameSuffixCondition: not(eq(ITSELF, 'temperature')) } },
        },
        expected: users.map((user) => ({ id: user.id, weather: { humidity: humidityOf(user.id) } })),
        calls: ALL_USERS,
    },
    {
        id: 'F3',
        label: 'A remote key of a joined relation, with a condition reading a column of the relation',
        root: 'items',
        input: {
            fields: ['id', 'user.temperature'],
            conditions: { 'user.temperature': { condition: eq('realm_id', 1) } },
        },
        expected: items.map((item) => ({
            id: item.id,
            user: userOf(item).realm_id === 1 ? { temperature: temperatureOf(item.user_id) } : {},
        })),
        calls: ALL_USERS,
    },
    {
        id: 'F4',
        label: 'E key narrowing the root alone, with a condition reading a column',
        root: 'users',
        // a column unique per user: TypeORM merges the entities of rows
        // alike in every selected column when the primary key is not.
        input: {
            fields: ['revision'],
            conditions: { revision: { condition: eq('email', '4@example.com') } },
        },
        expected: users.map((user) => (user.id === 4 ? { revision: REVISION } : {})),
    },
];

// -----------------------------------------------------------

/**
 * The query of a case input, sorted by `id`, on the page `pagination`
 * if given.
 */
export function buildCustomKeyResolverQuery(
    input: CustomKeyResolverCase['input'],
    pagination?: { limit: number, offset: number },
) : Query {
    const fields = (input.fields || []).map((name) => {
        if (name.startsWith('-')) {
            return new Field(name.substring(1), FieldOperator.EXCLUDE);
        }

        const conditions = input.conditions ? input.conditions[name] : undefined;

        return new Field(name, undefined, conditions?.condition, conditions?.nameSuffixCondition);
    });

    return new Query({
        relations: new Relations((input.relations || []).map((name) => new Relation(name))),
        fields: new Fields(fields),
        sorts: new Sorts([new Sort('id')]),
        ...(input.filters ? { filters: and(input.filters) } : {}),
        ...(pagination ? { pagination: new Pagination(pagination.limit, pagination.offset) } : {}),
    });
}

/**
 * The page a paginated run of a case reads: the second and third record.
 */
export const customKeyResolverPage = { limit: 2, offset: 1 };

/**
 * The records of {@link customKeyResolverPage}.
 */
export function pageCustomKeyRecords<T>(records: T[]) : T[] {
    const { limit, offset } = customKeyResolverPage;

    return records.slice(offset, offset + limit);
}

/**
 * The calls of the remote service on {@link customKeyResolverPage}:
 * each reads the users of the page only. Every case calling the service
 * reads unfiltered records.
 */
export function pageCustomKeyCalls(item: CustomKeyResolverCase) : number[][] {
    const records = pageCustomKeyRecords(buildCustomKeyResolverRecords(item.root));
    const ids = [...new Set(records.map((record) => Number(item.root === 'users' ? record.id : record.user_id)))]
        .sort((a, b) => a - b);

    return (item.calls ?? []).map(() => ids);
}

/**
 * The records of `root` as `@rapiq/adapter-memory` reads them: an item
 * with its user nested.
 */
export function buildCustomKeyResolverRecords(root: CustomKeyResolverCase['root']) : ObjectLiteral[] {
    if (root === 'users') {
        return users.map((user) => ({ ...user }));
    }

    return items.map((item) => ({ ...item, user: { ...userOf(item) } }));
}

const COLUMNS : Record<CustomKeyResolverCase['root'], string[]> = {
    users: ['id', 'email', 'realm_id'],
    items: ['id', 'title', 'user_id'],
};

const SERVED = ['temperature', 'weather', 'contact', 'display', 'isMaster', 'revision', 'handle', 'locale', 'theme'];

const RELATIONS = ['realm', 'items', 'users'];

/**
 * The records in the shape `expected` lists them: the columns of
 * {@link customKeyResolverData}, the served keys and an item's `user`.
 * A property holding `undefined` and a relation of a backend's fixture
 * are dropped, `ignore` names the columns a backend's fixture carries
 * beyond those; any other property is an error, so a column a resolver
 * required cannot stay behind unnoticed.
 */
export function projectCustomKeyRecords(
    records: ObjectLiteral[],
    root: CustomKeyResolverCase['root'],
    ignore: string[] = [],
) : ObjectLiteral[] {
    const project = (record: ObjectLiteral | null, table: CustomKeyResolverCase['root']) : ObjectLiteral | null => {
        if (record === null) {
            return null;
        }

        const output : ObjectLiteral = {};

        for (const [key, value] of Object.entries(record)) {
            if (typeof value === 'undefined') {
                continue;
            }

            if (table === 'items' && key === 'user') {
                output[key] = project(value as ObjectLiteral | null, 'users');

                continue;
            }

            if (COLUMNS[table].includes(key) || (table === 'users' && SERVED.includes(key))) {
                output[key] = isObject(value) ? { ...value } : value;

                continue;
            }

            if (RELATIONS.includes(key) || ignore.includes(key)) {
                continue;
            }

            throw new Error(`The record carries the unexpected property ${key}.`);
        }

        return output;
    };

    return records.map((record) => project(record, root) as ObjectLiteral);
}

/**
 * Assert that `run` is refused as a case expects: an `AdapterError` of
 * the feature, traced at the key (a 400).
 */
export async function expectCustomKeyRefusal(
    run: () => unknown,
    expected: { feature: string, path: string[] },
) : Promise<void> {
    let error : unknown;

    try {
        await run();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect(error).toMatchObject({
        feature: expected.feature,
        issues: [expect.objectContaining({ path: expected.path })],
    });
}
