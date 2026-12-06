/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, IKeyResolver } from '@rapiq/core';
import {
    Condition,
    ErrorCode,
    and,
    elemMatch,
    eq,
    gte,
    isBaseError,
    not,
    or,
} from '@rapiq/core';
import { filterKey, placeKeyCondition } from '../../../src';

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

    describe('placeKeyCondition', () => {
        const isClaimed = (name: string) => name.endsWith('.contact') || name === 'contact';

        it('places a condition on the records of the key at its relation path', () => {
            const condition = and(gte('age', 18), or(eq('email', 'a@b'), elemMatch('tags', eq('name', 'x'))));

            expect(placeKeyCondition(condition, {
                path: 'user',
                name: 'isAdult',
                negated: false,
                isClaimed,
            }))
                .toEqual(and(gte('user.age', 18), or(eq('user.email', 'a@b'), elemMatch('user.tags', eq('name', 'x')))));
            expect(placeKeyCondition(gte('age', 18), {
                path: '',
                name: 'isAdult',
                negated: false,
                isClaimed,
            }))
                .toEqual(gte('age', 18));
        });

        it('negates the positive condition of a negated leaf, null-inclusive', () => {
            expect(placeKeyCondition(gte('age', 18), {
                path: 'user',
                name: 'isAdult',
                negated: true,
                isClaimed,
            }))
                .toEqual(not(gte('user.age', 18)));
        });

        it('refuses a condition reading a claimed key, or one no adapter can place', () => {
            const refusal = expect.objectContaining({ feature: 'filters:key-resolver-condition', issues: [] });

            expect(() => placeKeyCondition(eq('contact', 'x'), {
                path: 'user',
                name: 'isAdult',
                negated: false,
                isClaimed,
            }))
                .toThrow(refusal);

            expect(() => placeKeyCondition(new Near('location', 5), {
                path: '',
                name: 'isAdult',
                negated: false,
                isClaimed,
            })).toThrow(refusal);
        });
    });
});
