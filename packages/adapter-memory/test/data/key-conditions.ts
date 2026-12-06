/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, ICondition } from '@rapiq/core';
import {
    Field,
    Fields,
    Query,
    Sort,
    Sorts,
    and,
    defineComputedKey,
    defineKeyResolvers,
    eq,
    gte,
    inArray,
    isBaseError,
    ne,
    nin,
    not,
    notStartsWith,
    or,
    size,
    startsWith,
} from '@rapiq/core';
import { contactKey } from './custom-key-resolvers';

/**
 * Conformance cases for the condition a key filter answers
 * (`defineComputedKey({ filter })`), run by every adapter over the data of
 * `key-resolver-parity.ts`: a user (realm 1, none, 2, 1), its realm
 * (whose `users` are users), an item (whose `user` is a user). Each
 * resolver below keeps `compute` and its condition consistent, so
 * the ids are what the computed values say. The adapters plan the
 * answers in one pre-pass of `@rapiq/adapter-kit`, before their own
 * pipeline:
 *
 * - The resolver sees the positive leaf and the adapter negates its
 *   answer null-inclusively (`not(size)`, `not(gte)`, `ne`).
 * - An empty `and()` stands for every record, an empty `or()` for none.
 * - A field may cross a to-one relation, never a to-many one.
 * - A key of an absent related record is null, like a column.
 * - The case policy is the key's, not that of the columns it reads.
 */

/**
 * The user's realm ids, one or none: a filter on its size stands for
 * whether the user has a realm.
 */
export const membershipsKey = defineComputedKey({
    name: 'memberships',
    requires: ['realm_id'],
    compute: (record) => (record.realm_id === null ? [] : [record.realm_id]),
    condition: (plan: ConditionPlan) => {
        if (plan.kind !== 'size') {
            return undefined;
        }

        if (plan.count === 0) {
            return eq('realm_id', null);
        }

        // nobody is a member of two realms.
        return plan.count === 1 ? ne('realm_id', null) : or();
    },
});

/**
 * Ten times the user's realm id, null without a realm: a filter supports
 * `gte` and the null check only, so a negated leaf must reach it
 * positive.
 */
export const realmScoreKey = defineComputedKey({
    name: 'realmScore',
    requires: ['realm_id'],
    compute: (record) => (record.realm_id === null ? null : Number(record.realm_id) * 10),
    condition: (plan: ConditionPlan) => {
        if (plan.kind === 'null-check') {
            return eq('realm_id', null);
        }

        if (plan.kind === 'compare' && plan.op === 'gte' && typeof plan.value === 'number') {
            // realm ids are integers: an integer operand on every backend.
            return gte('realm_id', Math.ceil(plan.value / 10));
        }

        return undefined;
    },
});

/**
 * Whether the user has a realm: never null on a user that exists.
 */
export const hasRealmKey = defineComputedKey({
    name: 'hasRealm',
    requires: ['realm_id'],
    compute: (record) => record.realm_id !== null,
    condition: (plan: ConditionPlan) => {
        if (plan.kind !== 'compare' || plan.op !== 'eq' || typeof plan.value !== 'boolean') {
            return undefined;
        }

        return plan.value ? ne('realm_id', null) : eq('realm_id', null);
    },
});

/**
 * Whether the user's realm is the realm 1, read through the to-one
 * relation `realm`.
 */
export const inFirstRealmKey = defineComputedKey({
    name: 'inFirstRealm',
    requires: ['realm_id'],
    compute: (record) => (record.realm_id === null ? null : Number(record.realm_id) === 1),
    condition: (plan: ConditionPlan) => (plan.kind === 'compare' && plan.op === 'eq' && plan.value === true ?
        eq('realm.id', 1) :
        undefined),
});

/**
 * Whether a realm is the realm 1: never null on a realm that exists, so
 * a null check, and the null of a membership, matches no realm.
 */
export const isFirstKey = defineComputedKey({
    name: 'isFirst',
    compute: (record) => Number(record.id) === 1,
    requires: ['id'],
    condition: (plan: ConditionPlan) => {
        const of = (value: unknown) => (value ? eq('id', 1) : ne('id', 1));

        if (plan.kind === 'null-check') {
            return or();
        }

        if (plan.kind === 'one-of') {
            const booleans = plan.values.every((value) => typeof value === 'boolean');

            return booleans ? or(...plan.values.map(of)) : undefined;
        }

        if (plan.kind !== 'compare' || plan.op !== 'eq' || typeof plan.value !== 'boolean') {
            return undefined;
        }

        return of(plan.value);
    },
});

/**
 * Ten times a realm's id, never null on a realm that exists: a filter
 * supports `gte` and the null check.
 */
export const rankKey = defineComputedKey({
    name: 'rank',
    compute: (record) => Number(record.id) * 10,
    requires: ['id'],
    condition: (plan: ConditionPlan) => {
        if (plan.kind === 'null-check') {
            return or();
        }

        if (plan.kind === 'compare' && plan.op === 'gte' && typeof plan.value === 'number') {
            return gte('id', Math.ceil(plan.value / 10));
        }

        return undefined;
    },
});

/**
 * Whether a realm has a member, read through the to-many relation
 * `users`: refused, since its rows would share the binding of the
 * filter around it.
 */
export const hasMembersKey = defineComputedKey({
    name: 'hasMembers',
    compute: () => null,
    condition: () => ne('users.id', null),
});

/**
 * The keys of the cases, one map for every adapter.
 */
export function createKeyConditionResolvers() {
    return defineKeyResolvers({
        user: [membershipsKey, realmScoreKey, hasRealmKey, inFirstRealmKey, contactKey],
        realm: [isFirstKey, rankKey, hasMembersKey],
    });
}

export type KeyConditionCase = {
    id: string,
    label: string,
    root: 'users' | 'items',
    filters: ICondition,
    caseSensitive?: string[],
    /**
     * The ids of the matching root records, or the refusal of the
     * condition (`filters:key-resolver-condition`, untraced: a 500).
     */
    expected: number[] | { feature: string },
    /**
     * The ids on an engine comparing text case-insensitively whatever the
     * case policy (mysql's default `*_ci` collation).
     */
    expectedCaseInsensitive?: number[],
    /**
     * The ids on an engine whose equality never folds case (sqlite
     * through `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle`).
     */
    expectedCaseSensitive?: number[],
    /**
     * Why `@rapiq/adapter-sql`, which sees no relation cardinality, skips
     * the case.
     */
    skipSql?: string,
};

export const keyConditionCases : KeyConditionCase[] = [
    {
        id: 'K1',
        label: 'a size leaf on a key',
        root: 'users',
        filters: size('memberships', 1),
        expected: [1, 3, 4],
    },
    {
        id: 'K2',
        label: 'a negated size leaf on a key: the answer is negated',
        root: 'users',
        filters: not(size('memberships', 1)),
        expected: [2],
    },
    {
        id: 'K3',
        label: 'a negated size leaf on a key of a to-one relation',
        root: 'items',
        filters: not(size('user.memberships', 1)),
        expected: [5],
    },
    {
        id: 'K4',
        label: 'a not() around an ordering leaf reaches the key positive, a null value matching',
        root: 'users',
        filters: not(gte('realmScore', 15)),
        expected: [1, 2, 4],
    },
    {
        id: 'K5',
        label: 'a not() around an ordering leaf on a key of a to-one relation',
        root: 'items',
        filters: not(gte('user.realmScore', 15)),
        expected: [1, 2, 4, 5],
    },
    {
        id: 'K6',
        label: 'an empty or() answer matches no record',
        root: 'users',
        filters: size('memberships', 2),
        expected: [],
    },
    {
        id: 'K7',
        label: 'a negated empty or() answer matches every record',
        root: 'users',
        filters: not(size('memberships', 2)),
        expected: [1, 2, 3, 4],
    },
    {
        id: 'K8',
        label: 'an empty and() answer matches every record',
        root: 'users',
        filters: startsWith('contact', 'mailto:'),
        expected: [1, 2, 3, 4],
    },
    {
        id: 'K9',
        label: 'a negated empty and() answer matches no record',
        root: 'users',
        filters: notStartsWith('contact', 'mailto:'),
        expected: [],
    },
    {
        id: 'K10',
        label: 'a field crossing a to-one relation',
        root: 'users',
        filters: eq('inFirstRealm', true),
        expected: [1, 4],
    },
    {
        id: 'K11',
        label: 'a field crossing a to-one relation, on a key of a to-one relation',
        root: 'items',
        filters: eq('user.inFirstRealm', true),
        expected: [1, 2, 4],
    },
    {
        id: 'K12',
        label: 'a field crossing a to-many relation is refused',
        root: 'users',
        filters: eq('realm.hasMembers', true),
        expected: { feature: 'filters:key-resolver-condition' },
        skipSql: 'the standalone adapter sees no relation cardinality',
    },
    {
        id: 'K13',
        label: 'a key of an absent to-one record is null: no match for a positive leaf',
        root: 'users',
        filters: eq('realm.isFirst', false),
        expected: [3],
    },
    {
        id: 'K14',
        label: 'a key of an absent to-one record is null: a match for a negated leaf',
        root: 'users',
        filters: ne('realm.isFirst', true),
        expected: [2, 3],
    },
    {
        id: 'K15',
        label: 'a key of an absent to-many record is null: no match for a positive leaf',
        root: 'users',
        filters: eq('realm.users.hasRealm', false),
        expected: [],
    },
    {
        id: 'K16',
        label: 'a key of an absent to-many record is null: a match for a negated leaf',
        root: 'users',
        filters: ne('realm.users.hasRealm', true),
        expected: [2],
    },
    {
        id: 'K17',
        label: 'the answer folds as the key does',
        root: 'users',
        filters: eq('contact', 'mailto:1@EXAMPLE.COM'),
        expected: [1],
        expectedCaseSensitive: [],
    },
    {
        id: 'K18',
        label: 'the answer compares case-sensitively when the key does',
        root: 'users',
        filters: eq('contact', 'mailto:1@EXAMPLE.COM'),
        caseSensitive: ['contact'],
        expected: [],
        expectedCaseInsensitive: [1],
    },
    {
        id: 'K19',
        label: 'the answer folds when the key does, though the column it reads does not',
        root: 'users',
        filters: eq('contact', 'mailto:1@EXAMPLE.COM'),
        caseSensitive: ['email'],
        expected: [1],
        expectedCaseSensitive: [],
    },
    {
        id: 'K21',
        label: 'a null check on a key of an absent to-one record matches it',
        root: 'users',
        filters: eq('realm.isFirst', null),
        expected: [2],
    },
    {
        id: 'K22',
        label: 'a negated null check on a key of an absent to-one record does not match it',
        root: 'users',
        filters: ne('realm.isFirst', null),
        expected: [1, 3, 4],
    },
    {
        id: 'K23',
        label: 'a membership holding null on a key of an absent to-one record matches it',
        root: 'users',
        filters: inArray('realm.isFirst', [true, null]),
        expected: [1, 2, 4],
    },
    {
        id: 'K24',
        label: 'a negated membership holding null on a key of an absent to-one record does not match it',
        root: 'users',
        filters: nin('realm.isFirst', [true, null]),
        expected: [3],
    },
    {
        id: 'K25',
        label: 'a membership without null on a key of an absent to-one record does not match it',
        root: 'users',
        filters: inArray('realm.isFirst', [true]),
        expected: [1, 4],
    },
    {
        id: 'K26',
        label: 'a negated membership without null on a key of an absent to-one record matches it',
        root: 'users',
        filters: nin('realm.isFirst', [true]),
        expected: [2, 3],
    },
    {
        id: 'K27',
        label: 'a comparison on a key of an absent to-one record does not match it',
        root: 'users',
        filters: gte('realm.rank', 15),
        expected: [3],
    },
    {
        id: 'K28',
        label: 'a negated comparison on a key of an absent to-one record matches it',
        root: 'users',
        filters: not(gte('realm.rank', 15)),
        expected: [1, 2, 4],
    },
    {
        id: 'K29',
        label: 'a null check on a key of an absent to-many record matches it',
        root: 'users',
        filters: eq('realm.users.realmScore', null),
        expected: [2],
    },
    {
        id: 'K30',
        label: 'a negated null check on a key of an absent to-many record does not match it',
        root: 'users',
        filters: ne('realm.users.realmScore', null),
        expected: [1, 3, 4],
    },
    {
        id: 'K20',
        label: 'a negated key leaf around a group with a column',
        root: 'users',
        filters: not(and(eq('hasRealm', true), eq('email', '1@example.com'))),
        expected: [2, 3, 4],
    },
];

/**
 * The query of a case: the root ids, in id order.
 */
export function buildKeyConditionQuery(item: KeyConditionCase) : Query {
    return new Query({
        fields: new Fields([new Field('id')]),
        filters: and(item.filters),
        sorts: new Sorts([new Sort('id')]),
    });
}

/**
 * Assert that `run` is refused as a case expects: an `AdapterError` of
 * the feature without an issue trace (a server configuration fault).
 */
export async function expectKeyConditionRefusal(run: () => unknown, expected: { feature: string }) : Promise<void> {
    let error : unknown;

    try {
        await run();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect(error).toMatchObject({ feature: expected.feature, issues: [] });
}
