/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, IKeyResolver } from '@rapiq/core';
import { ErrorCode, isBaseError } from '@rapiq/core';
import { filterKey } from '../../../src';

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
});
