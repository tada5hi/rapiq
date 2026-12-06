/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ConditionPlan,
    ICondition,
    KeyLoadRequest,
    ObjectLiteral,
    ScopedKey,
} from '@rapiq/core';
import {
    AdapterError,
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
    eq,
    isBaseError,
    isObject,
    not,
} from '@rapiq/core';
import { keyResolverParityData } from './key-resolver-parity';

/**
 * Conformance cases for custom key resolvers: resolvers an application
 * writes against each adapter's `IKeyResolver` seam from scratch, no
 * key-value factory involved. Every adapter suite serves the archetypes
 * on every `users` record a query reaches (the root of a `users` query,
 * `user` of an `items` query), runs each case against its engine over
 * {@link customKeyResolverData} and compares the records, after
 * {@link projectCustomKeyRecords}, with `expected`. The remote keys are
 * one resolver ({@link RemoteKeys}) all five adapters run unchanged; the
 * computed and constant keys are written per backend:
 *
 * - A `temperature`: a value of a remote service per user, read in one
 *   batched call per scope (remote, flat).
 * - C `weather.*`: a map per user (`temperature`, `humidity`) from one
 *   remote response (remote, wildcard prefix).
 * - B `contact` (`mailto:<email>`) and `display.*` (`contact`, `label` as
 *   `#<id>`): computed from the user's own columns, which the resolver
 *   requires, and filterable by an equality (computed, flat and prefix).
 * - D: the remote keys have no `filter`: a filter on one is refused
 *   with a 400 (`filters:key-resolver`).
 * - E `revision`: the same value on every user, computed from nothing:
 *   its load reads no rows and requires no column.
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
 * The relation paths a resolver of a backend without metadata (memory,
 * sql) serves, by query root.
 */
export const customKeyResolverPaths = {
    users: [''],
    items: ['user'],
};

export const temperatureOf = (id: unknown) => ((Number(id) * 37) % 50) - 10;

export const humidityOf = (id: unknown) => (Number(id) * 13) % 100;

export const contactOf = (email: unknown) => `mailto:${String(email)}`;

export const labelOf = (id: unknown) => `#${String(id)}`;

export const REVISION = 'r7';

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
 * A remote key referenced by two columns: `handle`, a user's name in the
 * directory of its realm, read in one call for the distinct
 * `(realm_id, email)` of the records of a scope (a user without a realm
 * references nothing and reads `null`). The mount finds the value of a
 * record by the very reference object the read received, so a value is
 * only mounted when `referenceOf` answers that object. The resolver
 * uses no context and fits every adapter; it serves the relation
 * `paths` of a query root. `calls` records the references of every read
 * as sorted `<realm_id>:<email>` strings (a driver may hand an id back
 * as a string).
 */
export function createHandleResolver(paths: string[]) {
    const calls : string[][] = [];

    type HandleLoad = {
        scope: string,
        reference: string[],
        fetch(references: unknown[]): Promise<ObjectLiteral[]>,
    };

    const resolver = {
        has: (key: ScopedKey) => paths.includes(key.scope) && key.name === 'handle',
        planLoads: (request: KeyLoadRequest) : HandleLoad[] => [...new Set(request.keys
            .filter((key) => !key.excluded)
            .map((key) => key.scope))]
            .map((scope) => ({
                scope,
                reference: ['realm_id', 'email'],
                fetch: async (references: unknown[]) => {
                    calls.push(references
                        .map((reference) => `${Number((reference as ObjectLiteral).realm_id)}:${(reference as ObjectLiteral).email}`)
                        .sort());

                    return references.map((reference) => ({
                        reference,
                        handle: handleOf((reference as ObjectLiteral).realm_id, (reference as ObjectLiteral).email),
                    }));
                },
            })),
        mount: (entities: ObjectLiteral[], { rows, referenceOf }: CustomKeyLoaded) => {
            const handles = new Map(rows.map((row) => [row.reference, row.handle]));

            for (const entity of entities) {
                entity.handle = handles.get(referenceOf(entity)) ?? null;
            }
        },
    };

    return { calls, resolver };
}

/**
 * The cases of {@link createHandleResolver}: the root of a users query
 * and a relation of an items query, each narrowed so the reference
 * columns are selected for the read and dropped again. The items of one
 * user reference one combination: it is read once.
 */
export const handleCases = [
    {
        root: 'users' as const,
        fields: ['id', 'handle'],
        expected: keyResolverParityData.users.map((user) => ({
            id: user.id,
            handle: user.realm_id === null ? null : handleOf(user.realm_id, user.email),
        })),
        calls: [['1:1@example.com', '1:4@example.com', '2:3@example.com']],
    },
    {
        root: 'items' as const,
        fields: ['id', 'user.handle'],
        expected: keyResolverParityData.items.map((item) => {
            const user = keyResolverParityData.users.find((entry) => entry.id === item.user_id)!;

            return { id: item.id, user: { handle: user.realm_id === null ? null : handleOf(user.realm_id, user.email) } };
        }),
        calls: [['1:1@example.com', '1:4@example.com', '2:3@example.com']],
    },
];

/**
 * The keys a resolver serves: the flat `names`, or every name below the
 * wildcard `prefix`.
 */
export type CustomKeyServing = {
    names: string[],
    prefix?: string,
};

export const temperatureKeys : CustomKeyServing = { names: ['temperature'] };

export const weatherKeys : CustomKeyServing = { names: ['temperature', 'humidity'], prefix: 'weather' };

export const contactKeys : CustomKeyServing = { names: ['contact'] };

export const displayKeys : CustomKeyServing = { names: ['contact', 'label'], prefix: 'display' };

export const revisionKeys : CustomKeyServing = { names: ['revision'] };

/**
 * The stored name a scoped name reads: the flat name, a name below the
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
 * What one scope of a record read asks of a resolver: the names to
 * mount there.
 */
export type CustomKeyRead = {
    scope: string,
    names: string[],
};

/**
 * The reads of a record read, by the rules every adapter shares: a
 * scope read without a fieldset reads every flat name (never a prefix),
 * a fieldset the names it requests (a whole prefix every name below
 * it), minus the excluded names.
 */
export function selectCustomKeyReads(
    request: KeyLoadRequest,
    serving: CustomKeyServing,
    serves: (scope: string) => boolean,
) : CustomKeyRead[] {
    const scopes = new Map<string, { names: Set<string>, excluded: Set<string> }>();
    const entry = (scope: string) => {
        let output = scopes.get(scope);

        if (!output) {
            output = { names: new Set(), excluded: new Set() };
            scopes.set(scope, output);
        }

        return output;
    };

    for (const key of request.keys) {
        const name = readCustomKeyName(serving, key.name);

        if (!name) {
            continue;
        }

        const read = entry(key.scope);
        const names = name === '*' ? serving.names : [name];

        names.forEach((item) => (key.excluded ? read.excluded : read.names).add(item));
    }

    if (!serving.prefix) {
        for (const scope of request.scopes.filter(serves)) {
            serving.names.forEach((name) => entry(scope).names.add(name));
        }
    }

    return [...scopes]
        .map(([scope, read]) => ({ scope, names: [...read.names].filter((name) => !read.excluded.has(name)) }))
        .filter((read) => read.names.length > 0);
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
    scope: string,
    names: string[],
    reference?: string,
    requires?: string[],
    fetch?(referenceIds: unknown[]): Promise<ObjectLiteral[]>,
};

/**
 * What every adapter hands to the mount of a load, as far as the
 * resolvers of this suite read it.
 */
export type CustomKeyLoaded = {
    load: { scope: string, names?: string[] },
    rows: ObjectLiteral[],
    referenceOf: (record: ObjectLiteral) => unknown,
};

/**
 * A and C: values of a remote service, read by the load's `fetch` in one
 * batched call per scope for the ids of its records (the `reference`,
 * selected for the read and dropped again). No `filter`: a remote value
 * is only known after the records were read (D). The resolver uses no
 * context and is the same object on all five adapters; it serves the
 * relation `paths` of a query root ({@link customKeyResolverPaths}).
 */
export class RemoteKeys {
    constructor(
        readonly serving: CustomKeyServing,
        readonly paths: string[],
        readonly service: WeatherService,
    ) {}

    has(key: ScopedKey) : boolean {
        return this.paths.includes(key.scope) && !!readCustomKeyName(this.serving, key.name);
    }

    planLoads(request: KeyLoadRequest) : CustomKeyLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => this.paths.includes(scope))
            .map((read) => ({
                scope: read.scope,
                reference: 'id',
                names: read.names,
                fetch: (ids) => this.service.read(ids),
            }));
    }

    mount(entities: ObjectLiteral[], {
        load,
        rows,
        referenceOf,
    }: CustomKeyLoaded) : void {
        const values = new Map(rows.map((row) => [String(row.user_id), row]));

        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, load.names || [], values.get(String(referenceOf(entity))));
        }
    }
}

/**
 * The values of the computed keys of a user record.
 */
export function computeContactValues(record: ObjectLiteral) : ObjectLiteral {
    return { contact: contactOf(record.email), label: labelOf(record.id) };
}

/**
 * The columns of the user record the computed names read.
 */
export function requireContactColumns(names: string[]) : string[] {
    return [...new Set(names.map((name) => (name === 'label' ? 'id' : 'email')))];
}

/**
 * The equality a filter leaf on a computed `contact` key renders: on the
 * email the operand names (`mailto:<email>`), compared case-insensitively
 * with `caseFold`, and its negation; `email` is `undefined` for an
 * operand naming none (a leaf no record matches). Every other operator,
 * and a leaf on `label`, is refused.
 */
export function planContactLeaf(key: ScopedKey, plan: ConditionPlan) : {
    email: string | undefined,
    caseFold: boolean,
    negated: boolean,
} {
    const contact = key.name === 'contact' || key.name === 'display.contact';

    if (!contact || plan.kind !== 'compare' || plan.op !== 'eq') {
        throw AdapterError.operatorUnsupported(plan.kind === 'compare' ? plan.op : plan.kind, key.name);
    }

    const value = typeof plan.value === 'string' ? plan.value : '';
    const head = value.substring(0, 'mailto:'.length);
    const named = plan.caseFold ? head.toLowerCase() === 'mailto:' : head === 'mailto:';

    return {
        email: named ? value.substring(head.length) : undefined,
        caseFold: plan.caseFold,
        negated: plan.negated,
    };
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
        id: 'A1',
        label: 'A remote key on the root, narrowed: the parent key is read and dropped',
        root: 'users',
        input: { fields: ['email', 'temperature'] },
        expected: users.map((user) => ({ email: user.email, temperature: temperatureOf(user.id) })),
        calls: ALL_USERS,
    },
    {
        id: 'A2',
        label: 'no fieldset: the closed set of every flat key (A, B, E), never a prefix (C)',
        root: 'users',
        input: {},
        expected: users.map((user) => ({
            ...user,
            temperature: temperatureOf(user.id),
            contact: contactOf(user.email),
            revision: REVISION,
        })),
        calls: ALL_USERS,
    },
    {
        id: 'A3',
        label: 'A remote key of a joined relation named without an include',
        root: 'items',
        input: { fields: ['id', 'user.temperature'] },
        expected: items.map((item) => ({ id: item.id, user: { temperature: temperatureOf(item.user_id) } })),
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
        id: 'B2',
        label: 'B computed key next to a pick of the column it requires: the column stays',
        root: 'users',
        input: { fields: ['email', 'contact'] },
        expected: users.map((user) => ({ email: user.email, contact: contactOf(user.email) })),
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
        id: 'E1',
        label: 'E a key reading nothing and requiring nothing narrows the root alone',
        root: 'users',
        input: { fields: ['revision'] },
        expected: users.map(() => ({ revision: REVISION })),
    },
    {
        id: 'E2',
        label: 'E a key reading nothing and requiring nothing narrows a joined relation alone',
        root: 'items',
        input: { fields: ['id', 'user.revision'] },
        expected: items.map((item) => ({ id: item.id, user: { revision: REVISION } })),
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

const SERVED = ['temperature', 'weather', 'contact', 'display', 'revision', 'handle'];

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
