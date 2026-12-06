/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, ObjectLiteral } from '../../../../src';
import { defineComputedKey, gte } from '../../../../src';
import { hydrate, key } from '../../../data/generic-key';

describe('src/key-resolver/generic/computed', () => {
    const fullName = defineComputedKey({
        name: 'fullName',
        requires: ['first', 'last'],
        compute: (record) => (record.first ? `${record.first} ${record.last}` : null),
    });
    const display = defineComputedKey({
        name: 'display.*',
        requires: ['email', 'id'],
        compute: (record) => ({ contact: `mailto:${record.email}`, label: `#${record.id}` }),
    });

    it('claims its name, or the prefix and every key below it', () => {
        expect(fullName.has(key('fullName'), undefined)).toBe(true);
        expect(fullName.has(key('first'), undefined)).toBe(false);
        expect(display.has(key('display'), undefined)).toBe(true);
        expect(display.has(key('display.contact'), undefined)).toBe(true);
        expect(display.has(key('contact'), undefined)).toBe(false);
    });

    it('requires its columns and mounts what compute answers, null for nothing', async () => {
        const records : ObjectLiteral[] = [{ first: 'Ada', last: 'Lovelace' }, { first: null }];
        const loads = await hydrate(fullName, records, [key('fullName')]);

        expect(loads).toEqual([expect.objectContaining({ requires: ['first', 'last'] })]);
        expect(loads[0]!.reference).toBeUndefined();
        expect(records.map((record) => record.fullName)).toEqual(['Ada Lovelace', null]);
    });

    it('loads a flat key for records read whole, never a prefix', async () => {
        expect(fullName.planLoads({ keys: [], whole: true }, undefined)).toHaveLength(1);
        expect(display.planLoads({ keys: [], whole: true }, undefined)).toEqual([]);
        expect(fullName.planLoads({ keys: [], whole: false }, undefined)).toEqual([]);
    });

    it('mounts the requested keys of a prefix map, without the excluded ones', async () => {
        const whole : ObjectLiteral[] = [{ id: 1, email: 'a@b' }];
        const named : ObjectLiteral[] = [{ id: 1, email: 'a@b' }];
        const rest : ObjectLiteral[] = [{ id: 1, email: 'a@b' }];

        await hydrate(display, whole, [key('display')]);
        await hydrate(display, named, [key('display.label')]);
        await hydrate(display, rest, [key('display'), key('display.label', true)]);

        expect(whole[0]!.display).toEqual({ contact: 'mailto:a@b', label: '#1' });
        expect(named[0]!.display).toEqual({ label: '#1' });
        expect(rest[0]!.display).toEqual({ contact: 'mailto:a@b' });
    });

    it('serves no filter without one', () => {
        expect(fullName.condition).toBeUndefined();
        expect(fullName.filter).toBeUndefined();
    });

    it('answers a filter leaf with the condition its condition option answers', () => {
        const plans : ConditionPlan[] = [];
        const isAdult = defineComputedKey({
            name: 'isAdult',
            requires: ['age'],
            compute: (record) => record.age >= 18,
            condition: (plan) => {
                plans.push(plan);

                return plan.kind === 'compare' && plan.value === true ? gte('age', 18) : undefined;
            },
        });
        const plan : ConditionPlan = {
            kind: 'compare',
            op: 'eq',
            field: 'isAdult',
            value: true,
            caseFold: false,
            negated: false,
        };

        expect(isAdult.condition!(key('isAdult'), plan, undefined)).toEqual(gte('age', 18));
        expect(isAdult.condition!(key('isAdult'), { ...plan, value: 'yes' }, undefined)).toBeUndefined();
        expect(plans).toEqual([plan, { ...plan, value: 'yes' }]);
    });

    it('keeps the columns it requires, whatever the list it was given becomes', () => {
        const requires = ['age'];
        const resolver = defineComputedKey({
            name: 'isAdult',
            requires,
            compute: () => null,
        });

        requires.push('email');

        expect(resolver.planLoads({ keys: [key('isAdult')], whole: false }, undefined))
            .toEqual([expect.objectContaining({ requires: ['age'] })]);
    });

    it('is a plain object of own members: a copy is the same resolver', async () => {
        const copy = { ...fullName };
        const records : ObjectLiteral[] = [{ first: 'Ada', last: 'Lovelace' }];

        expect(copy.has(key('fullName'), undefined)).toBe(true);

        await hydrate(copy, records, [key('fullName')]);

        expect(records[0]!.fullName).toEqual('Ada Lovelace');
    });

    it('refuses a name that is no undotted key or wildcard prefix', () => {
        for (const name of ['a.b', '', 'a.b.c.*.x']) {
            expect(() => defineComputedKey({ name, compute: () => null }))
                .toThrow(expect.objectContaining({ feature: 'key-resolver:name', issues: [] }));
        }
    });
});
