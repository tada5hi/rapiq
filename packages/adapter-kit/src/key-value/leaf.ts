/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, SchemaKey } from '@rapiq/core';
import { AdapterError, isObject } from '@rapiq/core';
import type {
    KeyValueLeaf,
    KeyValueLeafOperand,
    KeyValueLeafRender,
    KeyValueOperand,
    KeyValueSource,
} from './types';

const LEAF_OPERATORS : Partial<Record<ConditionPlan['kind'], string>> = {
    'mod': 'mod',
    'size': 'size',
    'elem-match': 'elemMatch',
};

const MATCH_OPERATORS : Record<string, string> = {
    starts: 'startsWith',
    ends: 'endsWith',
    contains: 'contains',
    regex: 'regex',
};

/**
 * Plan a filter leaf on a key a key-value source serves, by the rules
 * every adapter shares: the leaf is an existence check over the rows of
 * the stored name (see {@link KeyValueLeaf}). Only `eq`, `ne`, `in`,
 * `nin` and the null checks have such a form: any other leaf (a range,
 * the like family, regex, mod, size, elemMatch) is refused with
 * `operatorUnsupported`, a leaf on the prefix itself (the whole map) with
 * `featureUnsupported('filters:key-resolver-prefix')` and an operand the
 * source cannot encode with `keyValueInvalid`, both traced at the key (a
 * client error). An operand `encode` turns into several stored forms
 * contributes each as an operand of its own: the existence check is
 * already "a row matching any operand", so the forms are or-ed per
 * filter operand, in `in`, `nin` and a negation alike. Only an operand that was a string folds: a custom
 * `encode` may turn `true` into `'TRUE'`, which must still match
 * exactly. An operand `encode` returns with `fold: false` never folds.
 */
export function planKeyValueLeaf(
    source: Pick<KeyValueSource, 'mount' | 'encode'>,
    key: SchemaKey,
    plan: ConditionPlan,
) : KeyValueLeaf {
    const field = 'field' in plan ? plan.field : key.name;

    if (plan.kind === 'match') {
        throw AdapterError.operatorUnsupported(MATCH_OPERATORS[plan.pattern.mode] || plan.pattern.mode, field);
    }

    if (plan.kind !== 'null-check' && plan.kind !== 'compare' && plan.kind !== 'one-of') {
        throw AdapterError.operatorUnsupported(LEAF_OPERATORS[plan.kind] || plan.kind, field);
    }

    const stored = source.mount.resolve(key.name);

    // the prefix itself names the whole map, no single row.
    if (typeof stored === 'undefined') {
        throw AdapterError.keyResolverPrefixUnsupported(field);
    }

    const encode = (value: unknown, caseFold: boolean) : KeyValueLeafOperand[] => {
        const encoded = source.encode(value, stored);
        const operands = Array.isArray(encoded) ? Array.from(encoded) : [encoded];

        const refused = operands.some((operand) => !isObject(operand));

        if (operands.length === 0 || refused) {
            throw AdapterError.keyValueInvalid(field);
        }

        return (operands as KeyValueOperand[]).map((operand) => ({
            ...operand,
            fold: caseFold && typeof value === 'string' && operand.fold !== false,
        }));
    };

    if (plan.kind === 'null-check') {
        // a row whose value is null mounts as null: null to the filter
        // as well, so `is null` is "no row with a value".
        return {
            stored,
            operands: undefined,
            negated: !plan.negated,
            includesNull: false,
        };
    }

    if (plan.kind === 'compare') {
        if (plan.op !== 'eq') {
            throw AdapterError.operatorUnsupported(plan.op, field);
        }

        return {
            stored,
            operands: encode(plan.value, plan.caseFold),
            negated: plan.negated,
            includesNull: false,
        };
    }

    return {
        stored,
        operands: plan.values.flatMap((value) => encode(value, plan.caseFold)),
        negated: plan.negated,
        includesNull: plan.includesNull,
    };
}

/**
 * Compose a planned leaf from existence checks: `exists(operands,
 * negated)` of the leaf, and for a set membership including `null` the
 * presence check joined to it (`in [a, null]`: a row matching `a`, or no
 * row with a value; `nin [a, null]`: no row matching `a`, and a row with
 * a value). Every check is two-valued, so a negated leaf is the exact
 * complement of its positive twin.
 */
export function renderKeyValueLeaf<T>(leaf: KeyValueLeaf, render: KeyValueLeafRender<T>) : T {
    const output = render.exists(leaf.operands, leaf.negated);

    if (!leaf.includesNull) {
        return output;
    }

    return leaf.negated ?
        render.and(output, render.exists(undefined, false)) :
        render.or(output, render.exists(undefined, true));
}
