/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ConditionPlan,
    ElemMatchPlan,
    ICondition,
    IKeyResolver,
} from '@rapiq/core';
import {
    Condition,
    ErrorCode,
    ITSELF,
    and,
    elemMatch,
    eq,
    gte,
    inArray,
    isBaseError,
    mod,
    ne,
    nin,
    not,
    or,
    planCondition,
    size,
} from '@rapiq/core';
import { filterKey, planKeyFilters } from '../../../src';

/**
 * A condition of the application's own, opaque to every adapter.
 */
class Near extends Condition<number> {
    constructor(readonly field: string, value: number) {
        super('near', value);
    }
}

const plan : ConditionPlan = {
    kind: 'compare',
    op: 'eq',
    field: 'temperature',
    value: 20,
    caseFold: false,
    negated: false,
};

describe('src/keys/filter', () => {
    it('hands a leaf to the resolver claiming its key', () => {
        const resolver : Pick<IKeyResolver<string, string>, 'filter'> = { filter: (key, condition, context) => `${context}:${key.schema}.${key.name}:${condition.kind}` };

        expect(filterKey(resolver, { schema: 'user', name: 'temperature' }, plan, 'ctx', 'owner'))
            .toEqual('ctx:user.temperature:compare');
    });

    it('refuses a fragment the adapter does not render', () => {
        const resolver : Pick<IKeyResolver<string, string>, 'filter'> = { filter: () => 5 as never };

        expect(() => filterKey(resolver, { schema: 'user', name: 'temperature' }, plan, 'ctx', '', (input) => typeof input === 'string'))
            .toThrow(expect.objectContaining({ feature: 'filters:key-resolver-fragment', issues: [] }));
    });

    it('refuses a leaf on a key whose resolver cannot filter, traced at the key the request named', () => {
        let error : unknown;

        try {
            filterKey({}, { schema: 'user', name: 'weather.humidity' }, plan, undefined, 'user');
        } catch (e) {
            error = e;
        }

        expect(isBaseError(error)).toBe(true);
        expect(error).toMatchObject({
            feature: 'filters:key-resolver',
            code: ErrorCode.FEATURE_UNSUPPORTED,
            issues: [expect.objectContaining({ meta: { parameter: 'filters' }, path: ['user', 'weather', 'humidity'] })],
        });
    });

    describe('planKeyFilters', () => {
        /**
         * A resolver answering `answer` for every leaf, recording the
         * leaves it was asked for.
         */
        const createResolver = (answer: (plan: ConditionPlan) => unknown) => {
            const plans : ConditionPlan[] = [];
            const resolver : IKeyResolver = {
                has: () => true,
                condition: (_key, leaf) => {
                    plans.push(leaf);

                    return answer(leaf) as ICondition;
                },
                planLoads: () => [],
                mount: () => undefined,
            };

            return { plans, resolver };
        };

        // the keys of a user, at the root and below a relation: the last
        // segment of a name.
        const plan = (
            condition: ICondition,
            resolver: IKeyResolver,
            options: { caseSensitive?: string[], isToMany?: (path: string) => boolean } = {},
        ) => planKeyFilters(condition, {
            ...options,
            resolve: (name) => {
                const index = name.lastIndexOf('.');
                const path = index === -1 ? '' : name.substring(0, index);
                const key = name.substring(index + 1);

                return ['isAdult', 'score', 'k', 'contact'].includes(key) ?
                    {
                        path,
                        name: key,
                        key: { schema: 'user', name: key },
                        resolver,
                    } :
                    { path, name: key };
            },
            context: (path) => path,
        });
        const adult = () => createResolver(() => gte('age', 18));

        it('answers a leaf on a claimed key with its condition, placed at its relation path, on records that exist', () => {
            expect(plan(eq('isAdult', true), adult().resolver)).toEqual(planCondition(gte('age', 18)));
            expect(plan(eq('user.isAdult', true), adult().resolver))
                .toEqual(planCondition(and(gte('user.age', 18), ne('user.id', null))));
            // a column stays a column.
            expect(plan(eq('email', 'a@b'), adult().resolver)).toEqual(planCondition(eq('email', 'a@b')));
        });

        it('keeps the verdict of the positive leaf for a null value on an absent related record', () => {
            const answer = createResolver(() => eq('age', null)).resolver;
            const present = planCondition(ne('user.id', null))!;
            const absent = planCondition(eq('user.id', null))!;
            const placed = planCondition(eq('user.age', null))!;

            // a null check holds for a null value: an absent record matches.
            expect(plan(eq('user.isAdult', null), answer)).toEqual({
                kind: 'compound',
                operator: 'or',
                negated: false,
                children: [{
                    kind: 'compound',
                    operator: 'and',
                    negated: false,
                    children: [placed, present],
                }, absent],
            });
            // a membership holding null too, one without null does not.
            expect(plan(inArray('user.isAdult', [true, null]), answer)).toMatchObject({ operator: 'or' });
            expect(plan(inArray('user.isAdult', [true]), answer)).toMatchObject({ operator: 'and', children: [placed, present] });
            // a comparison never holds for null.
            expect(plan(gte('user.isAdult', 1), answer)).toMatchObject({ operator: 'and', children: [placed, present] });
        });

        it('hands the resolver the positive leaf relative to its records, and negates the answer null-inclusive', () => {
            const { plans, resolver } = adult();

            expect(plan(ne('user.isAdult', true), resolver)).toEqual({
                kind: 'compound',
                operator: 'and',
                negated: true,
                children: [planCondition(and(gte('user.age', 18), ne('user.id', null)))],
            });
            plan(not(gte('score', 15)), resolver);
            plan(nin('k', [1, 2]), resolver);

            expect(plans).toEqual([
                expect.objectContaining({
                    kind: 'compare',
                    field: 'isAdult',
                    op: 'eq',
                    negated: false,
                }),
                expect.objectContaining({
                    kind: 'compare',
                    field: 'score',
                    op: 'gte',
                    negated: false,
                }),
                expect.objectContaining({
                    kind: 'one-of',
                    field: 'k',
                    negated: false,
                }),
            ]);
        });

        it('keeps the negation of a size or mod leaf around its answer', () => {
            const { resolver } = adult();

            for (const leaf of [size('k', 1), mod('k', 2, 1)]) {
                expect(plan(not(leaf), resolver)).toEqual({
                    kind: 'compound',
                    operator: 'and',
                    negated: true,
                    children: [planCondition(gte('age', 18))],
                });
            }
        });

        it('reads an empty and() as every record and an empty or() as none, negated too', () => {
            const answer = (condition: ICondition) => createResolver(() => condition).resolver;

            expect(plan(eq('k', 1), answer(and()))).toEqual({ kind: 'constant', verdict: true });
            expect(plan(eq('k', 1), answer(or()))).toEqual({ kind: 'constant', verdict: false });
            expect(plan(eq('k', 1), answer(not()))).toEqual({ kind: 'constant', verdict: false });
            expect(plan(ne('k', 1), answer(or()))).toEqual({
                kind: 'compound',
                operator: 'and',
                negated: true,
                children: [{ kind: 'constant', verdict: false }],
            });
            // a nested group keeps its verdict: and(x, false) holds for none.
            expect(plan(eq('k', 1), answer(and(eq('age', 1), or())))).toEqual({
                kind: 'compound',
                operator: 'and',
                negated: false,
                children: [planCondition(eq('age', 1)), { kind: 'constant', verdict: false }],
            });
        });

        it('reads an empty group inside an elemMatch of the answer as its verdict, keeping the elemMatch', () => {
            const answer = (condition: ICondition) => createResolver(() => condition).resolver;

            expect(plan(eq('k', 1), answer(elemMatch('tags', or())))).toEqual({
                kind: 'elem-match',
                field: 'tags',
                condition: { kind: 'constant', verdict: false },
            });
            expect(plan(eq('k', 1), answer(elemMatch('tags', and(eq(ITSELF, 'x'), and()))))).toEqual({
                kind: 'elem-match',
                field: 'tags',
                condition: {
                    kind: 'compound',
                    operator: 'and',
                    negated: false,
                    children: [(planCondition(elemMatch('tags', eq(ITSELF, 'x'))) as ElemMatchPlan).condition, { kind: 'constant', verdict: true }],
                },
            });
        });

        it('compares the answer by the case policy of the key, not of the columns it reads', () => {
            const { resolver } = createResolver(() => eq('email', 'A@B'));
            const caseFold = (policy: string[]) => (plan(eq('contact', 'mailto:A@B'), resolver, { caseSensitive: policy }) as { caseFold: boolean }).caseFold;

            expect(caseFold([])).toBe(true);
            expect(caseFold(['contact'])).toBe(false);
            expect(caseFold(['email'])).toBe(true);
        });

        it('refuses an answer reading a claimed key or crossing a to-many relation, in an elemMatch too, or of its own class', () => {
            const refusal = expect.objectContaining({ feature: 'filters:key-resolver-condition', issues: [] });
            const isToMany = (path: string) => path.endsWith('items');
            const refuse = (answer: ICondition) => expect(() => plan(eq('user.isAdult', true), createResolver(() => answer).resolver, { isToMany }))
                .toThrow(refusal);

            refuse(eq('contact', 'x'));
            refuse(eq('items.title', 'x'));
            refuse(elemMatch('items', eq('title', 'x')));
            refuse(elemMatch('tags', eq('contact', 'x')));
            refuse(new Near('location', 5));
            refuse(elemMatch('tags', new Near('location', 5)));
            // the target of an elemMatch is read too.
            refuse(elemMatch('contact', eq(ITSELF, 'x')));

            // a to-one relation stays allowed.
            expect(plan(eq('user.isAdult', true), createResolver(() => eq('realm.id', 1)).resolver, { isToMany }))
                .toEqual(planCondition(and(eq('user.realm.id', 1), ne('user.id', null))));
        });

        it('refuses an answer that is no condition, and leaves a leaf it answers none for to the fragment', () => {
            const refusal = expect.objectContaining({ feature: 'filters:key-resolver-condition', issues: [] });

            for (const answer of [Promise.resolve(gte('age', 18)), {
                operator: 'gte',
                field: 'age',
                value: 18,
            }]) {
                expect(() => plan(eq('isAdult', true), createResolver(() => answer).resolver)).toThrow(refusal);
            }

            expect(plan(eq('isAdult', true), createResolver(() => undefined).resolver)).toEqual(planCondition(eq('isAdult', true)));
        });
    });
});
