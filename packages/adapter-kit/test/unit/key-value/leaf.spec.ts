/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan } from '@rapiq/core';
import {
    ErrorCode,
    eq,
    flatKeyMount,
    gt,
    inArray,
    isBaseError,
    not,
    planCondition,
    prefixKeyMount,
    startsWith,
} from '@rapiq/core';
import type { KeyValueLeaf, KeyValueOperand } from '../../../src';
import {
    createServedKeys,
    defineKeyValueSource,
    planKeyValueLeaf,
    renderKeyValueLeaf,
} from '../../../src';
import { expectFeature } from './utils';

const settings = defineKeyValueSource({ keys: ['locale'] });
const attributes = defineKeyValueSource({ prefix: 'attributes' });

function plan(condition: Parameters<typeof planCondition>[0]) : ConditionPlan {
    return planCondition(condition) as ConditionPlan;
}

// a leaf as a readable formula.
const show = (leaf: KeyValueLeaf) => renderKeyValueLeaf<string>(leaf, {
    exists: (operands, negated) => `${negated ? '!' : ''}E(${operands ? operands.map((item) => `${item.value}${item.fold ? '~' : ''}`).join(',') : '*'})`,
    and: (left, right) => `(${left} & ${right})`,
    or: (left, right) => `(${left} | ${right})`,
});

describe('src/key-value/leaf', () => {
    it('plans equality, its negation and the null checks as existence checks', () => {
        expect(show(planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(eq('locale', 'de'))))).toEqual('E(de~)');
        expect(show(planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(not(eq('locale', 'de')))))).toEqual('!E(de~)');
        expect(show(planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(eq('locale', null))))).toEqual('!E(*)');
        expect(show(planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(not(eq('locale', null)))))).toEqual('E(*)');
    });

    it('joins the presence check of a set naming null', () => {
        expect(show(planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(inArray('locale', ['de', null])))))
            .toEqual('(E(de~) | !E(*))');
        expect(show(planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(not(inArray('locale', ['de', null]))))))
            .toEqual('(!E(de~) & E(*))');
    });

    it('folds only an operand that was a string, in its stored form', () => {
        const leaf = planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(inArray('locale', ['de', 30, true])));

        expect(leaf.operands).toEqual([
            { value: 'de', fold: true },
            { value: '30', fold: false },
            { value: 'true', fold: false },
        ]);
    });

    it('never folds an operand encode marks fold: false, nor one it marks fold: true beyond the policy', () => {
        const exact = defineKeyValueSource({
            keys: ['locale'],
            encode: (value) => ({ value: `h:${String(value).toLowerCase()}`, fold: false }),
        });
        const eager = defineKeyValueSource({
            keys: ['locale'],
            encode: (value) => ({ value: String(value), fold: true }),
        });

        expect(planKeyValueLeaf(exact, { schema: 'user', name: 'locale' }, plan(inArray('locale', ['DE', 30]))).operands).toEqual([
            { value: 'h:de', fold: false },
            { value: 'h:30', fold: false },
        ]);
        expect(planKeyValueLeaf(eager, { schema: 'user', name: 'locale' }, plan(inArray('locale', ['de', 30]))).operands).toEqual([
            { value: 'de', fold: true },
            { value: '30', fold: false },
        ]);
    });

    it('contributes every stored form of an operand, refusing an empty list', () => {
        const twice = defineKeyValueSource({
            keys: ['locale'],
            encode: (value) => (typeof value === 'string' ?
                [{ value }, { value: JSON.stringify(value), condition: eq('type', 'legacy') }] :
                []),
        });

        expect(show(planKeyValueLeaf(twice, { schema: 'user', name: 'locale' }, plan(eq('locale', 'de'))))).toEqual('E(de~,"de"~)');
        expect(show(planKeyValueLeaf(twice, { schema: 'user', name: 'locale' }, plan(not(inArray('locale', ['de', 'en'])))))).toEqual('!E(de~,"de"~,en~,"en"~)');

        expect(planKeyValueLeaf(twice, { schema: 'user', name: 'locale' }, plan(eq('locale', 'de'))).operands![1])
            .toEqual({
                value: '"de"', 
                condition: eq('type', 'legacy'), 
                fold: true, 
            });

        let error : unknown;

        try {
            planKeyValueLeaf(twice, { schema: 'user', name: 'locale' }, plan(eq('locale', 30)));
        } catch (e) {
            error = e;
        }

        expect(isBaseError(error) && error.code).toEqual(ErrorCode.KEY_VALUE_INVALID);

        const sparse = defineKeyValueSource({
            keys: ['locale'],
            encode: () => new Array<KeyValueOperand>(1),
        });

        error = undefined;

        try {
            planKeyValueLeaf(sparse, { schema: 'user', name: 'locale' }, plan(inArray('locale', ['de'])));
        } catch (e) {
            error = e;
        }

        expect(isBaseError(error) && error.code).toEqual(ErrorCode.KEY_VALUE_INVALID);
    });

    it('reads the stored name of a key below a prefix, dots kept', () => {
        expect(planKeyValueLeaf(attributes, { schema: 'user', name: 'attributes.app.theme' }, plan(eq('attributes.app.theme', 'x'))).stored)
            .toEqual('app.theme');
    });

    it('refuses an operator without a key-value form, the prefix itself and an operand it cannot encode', () => {
        const refuse = (fn: () => unknown, code: string) => {
            let error : unknown;

            try {
                fn();
            } catch (e) {
                error = e;
            }

            expect(isBaseError(error)).toBe(true);
            expect((error as { code?: string }).code).toEqual(code);
        };

        refuse(() => planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(gt('locale', 'a'))), ErrorCode.OPERATOR_UNSUPPORTED);
        refuse(() => planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(startsWith('locale', 'a'))), ErrorCode.OPERATOR_UNSUPPORTED);
        expectFeature(() => planKeyValueLeaf(attributes, { schema: 'user', name: 'attributes' }, plan(eq('attributes', 'a'))), 'filters:key-resolver-prefix');
        refuse(() => planKeyValueLeaf(settings, { schema: 'user', name: 'locale' }, plan(eq('locale', new Date()))), ErrorCode.KEY_VALUE_INVALID);
    });
});

describe('src/key-value/served', () => {
    it('serves the flat names and the keys below a prefix', () => {
        const served = createServedKeys([flatKeyMount(['locale']), prefixKeyMount('attributes')]);

        expect(served.has('locale')).toBe(true);
        expect(served.has('attributes.app.theme')).toBe(true);
        expect(served.has('attributes')).toBe(false);
        expect(served.has('theme')).toBe(false);
        expect(served.hasPrefix('attributes')).toBe(true);
        expect(served.hasPrefix('locale')).toBe(false);
    });
});
