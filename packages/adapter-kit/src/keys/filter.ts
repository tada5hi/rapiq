/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ConditionPlan,
    ICondition,
    IKeyResolver,
    ResolvedKey,
    SchemaKey,
} from '@rapiq/core';
import {
    AdapterError,
    Filter,
    FilterFieldOperator,
    Filters,
    ITSELF,
    eq,
    isCondition,
    isFilter,
    isFilters,
    ne,
    planCondition,
    stringifyKey,
} from '@rapiq/core';
import type { KeyFilterOptions } from './types';

/**
 * The backend fragment of a filter leaf on `key`, a key `resolver`
 * claims (`IKeyResolver.filter`), for a leaf its `condition` did not
 * answer. A resolver without `filter` serves keys no filter reads: the
 * leaf is refused with `AdapterError.keyResolverUnsupported('filters',
 * <key>)`, traced at the key the request named (`path` of its records
 * and the name joined), so it is answered with a 400. An answer
 * `isFragment` refuses is a server configuration fault
 * (`featureUnsupported('filters:key-resolver-fragment')`).
 */
export function filterKey<CONTEXT, FRAGMENT>(
    resolver: Pick<IKeyResolver<CONTEXT, FRAGMENT>, 'filter'>,
    key: SchemaKey,
    plan: ConditionPlan,
    context: CONTEXT,
    path: string,
    isFragment: (input: unknown) => boolean = () => true,
) : FRAGMENT {
    const name = stringifyKey({ path, name: key.name });

    if (!resolver.filter) {
        throw AdapterError.keyResolverUnsupported('filters', name);
    }

    const fragment = resolver.filter(key, plan, context);

    if (!isFragment(fragment)) {
        throw AdapterError.featureUnsupported(
            'filters:key-resolver-fragment',
            `The key resolver of ${name} answered a filter leaf with no fragment of the adapter.`,
        );
    }

    return fragment;
}

// -----------------------------------------------------------

/**
 * The refusal of a condition a key resolver answered that no adapter
 * can place.
 */
function refuseCondition(key: string, reason: string) : AdapterError {
    return AdapterError.featureUnsupported(
        'filters:key-resolver-condition',
        `The condition a key resolver answered for ${key} ${reason}.`,
    );
}

type Placement<CONTEXT> = KeyFilterOptions<CONTEXT> & {
    /**
     * The key the condition was answered for, as the request named it.
     */
    key: string,
};

/**
 * Check the fields of `condition`, relative to the records at `base` (a
 * relation path from the root): none may read a claimed key or cross a
 * to-many relation, and every node is a filter or a group of filters.
 * An `elemMatch` checks its target and its interior, relative to the
 * element.
 */
function assertPlaceable<CONTEXT>(condition: ICondition, base: string, options: Placement<CONTEXT>) : void {
    if (isFilters(condition)) {
        for (const child of condition.value) {
            assertPlaceable(child, base, options);
        }

        return;
    }

    if (!isFilter(condition)) {
        throw refuseCondition(options.key, 'is no filter or group of filters');
    }

    if (condition.field === ITSELF) {
        return;
    }

    const absolute = base.length > 0 ? `${base}.${condition.field}` : condition.field;
    const elemMatch = condition.operator === FilterFieldOperator.ELEM_MATCH;

    // the relations the field crosses, split at its dots as a key is
    // (the target of an elemMatch too): a to-many one would bind the
    // records of the key to the rows of the filter around it.
    if (options.isToMany) {
        const heads : string[] = elemMatch ? [absolute] : [];

        for (let index = condition.field.indexOf('.'); index > 0; index = condition.field.indexOf('.', index + 1)) {
            heads.push(absolute.substring(0, absolute.length - condition.field.length + index));
        }

        for (const head of heads) {
            if (options.isToMany(head)) {
                throw refuseCondition(options.key, `crosses the to-many relation ${head}`);
            }
        }
    }

    // the field, the target of an elemMatch included, is no claimed key.
    if (options.resolve && options.resolve(absolute)?.resolver) {
        throw refuseCondition(options.key, `reads the claimed key ${absolute}`);
    }

    if (elemMatch && isCondition(condition.value)) {
        assertPlaceable(condition.value, absolute, options);
    }
}

/**
 * Place a condition on the records of a key at the relation path
 * `path` of the key's records: each field is prefixed with it (`age` of
 * a user becomes `user.age` for `user.isAdult`). An `elemMatch` keeps
 * the fields of its interior, relative to the element.
 */
function placeAt(condition: ICondition, path: string) : ICondition {
    if (path.length === 0) {
        return condition;
    }

    if (isFilters(condition)) {
        return new Filters(
            condition.operator,
            condition.value.map((child) => placeAt(child, path)),
            { preserved: condition.preserved },
        );
    }

    if (isFilter(condition) && condition.field !== ITSELF) {
        return new Filter(condition.operator, `${path}.${condition.field}`, condition.value, { preserved: condition.preserved });
    }

    return condition;
}

/**
 * The answer with every empty group replaced by a leaf of its verdict:
 * an empty `and()` holds for every record, an empty `or()` for none, a
 * `not()` and a `nor()` their complements (a group never vanishes,
 * unlike in a client filter), inside an `elemMatch` too, which keeps
 * its target. A membership of no value is the leaf planned as a
 * constant.
 */
function settleEmptyGroups(condition: ICondition) : ICondition {
    if (isFilters(condition)) {
        if (condition.value.length === 0) {
            const negated = condition.operator === 'not' || condition.operator === 'nor';
            const conjunction = condition.operator === 'and' || condition.operator === 'not';

            return new Filter(conjunction !== negated ? FilterFieldOperator.NOT_IN : FilterFieldOperator.IN, 'id', []);
        }

        return new Filters(
            condition.operator,
            condition.value.map((child) => settleEmptyGroups(child)),
            { preserved: condition.preserved },
        );
    }

    if (isFilter(condition) && condition.operator === FilterFieldOperator.ELEM_MATCH && isCondition(condition.value)) {
        return new Filter(condition.operator, condition.field, settleEmptyGroups(condition.value), { preserved: condition.preserved });
    }

    return condition;
}

/**
 * Lower a placed answer with the case policy of its key, every empty
 * group read as its verdict (see `settleEmptyGroups`).
 */
function lowerAnswer(condition: ICondition, caseSensitive: boolean) : ConditionPlan {
    return planCondition(settleEmptyGroups(condition), { caseSensitive }) ?? { kind: 'constant', verdict: true };
}

/**
 * Whether a positive leaf holds for a null value: a null check, and a
 * membership listing null; a comparison, a pattern, an arithmetic, a
 * size and an element match never do.
 */
function holdsForNull(plan: ConditionPlan) : boolean {
    switch (plan.kind) {
        case 'null-check': {
            return true;
        }
        case 'one-of': {
            return plan.includesNull;
        }
        default: {
            return false;
        }
    }
}

/**
 * Whether the read compares `field` case-sensitively.
 */
function isCaseSensitive(field: string, policy: string[] | boolean | undefined) : boolean {
    return policy === true || (Array.isArray(policy) && policy.includes(field));
}

/**
 * The plan of a leaf on a claimed key whose resolver answers a
 * condition: the answer for the positive leaf, placed at the key's
 * relation path, holding on records that exist there (an absent one,
 * whose key is null, takes the verdict of the positive leaf for null)
 * and negated for a negated leaf. Undefined for any other leaf.
 */
function lowerKeyLeaf<CONTEXT>(
    plan: Exclude<ConditionPlan, { kind: 'compound' | 'constant' }>,
    options: KeyFilterOptions<CONTEXT>,
) : ConditionPlan | undefined {
    if (plan.field === ITSELF || !options.resolve) {
        return undefined;
    }

    const resolved : ResolvedKey<IKeyResolver<CONTEXT, any, any, any>> | undefined = options.resolve(plan.field);

    if (!resolved || !resolved.resolver || !resolved.key || !resolved.resolver.condition) {
        return undefined;
    }

    const { path } = resolved;
    const key = stringifyKey({ path, name: resolved.name });
    const negated = 'negated' in plan && plan.negated;
    const positive = {
        ...plan,
        field: resolved.key.name,
        ...('negated' in plan ? { negated: false } : {}),
    } as ConditionPlan;
    const answer : unknown = resolved.resolver.condition(resolved.key, positive, options.context(path));

    if (typeof answer === 'undefined') {
        return undefined;
    }

    if (!isCondition(answer)) {
        throw refuseCondition(key, 'is no condition');
    }

    assertPlaceable(answer, path, { ...options, key });

    let output = lowerAnswer(placeAt(answer, path), isCaseSensitive(plan.field, options.caseSensitive));

    // a key of a related record that does not exist is null, like a
    // column: the answer holds on records that exist, and an absent one
    // takes the verdict of the positive leaf for a null value.
    if (path.length > 0) {
        output = {
            kind: 'compound',
            operator: 'and',
            negated: false,
            children: [output, planCondition(ne(`${path}.id`, null))!],
        };

        if (holdsForNull(positive)) {
            output = {
                kind: 'compound',
                operator: 'or',
                negated: false,
                children: [output, planCondition(eq(`${path}.id`, null))!],
            };
        }
    }

    // the null-inclusive complement of the positive answer.
    return negated ?
        {
            kind: 'compound',
            operator: 'and',
            negated: true,
            children: [output],
        } :
        output;
}

function rewrite<CONTEXT>(plan: ConditionPlan, options: KeyFilterOptions<CONTEXT>) : ConditionPlan {
    switch (plan.kind) {
        case 'compound': {
            return { ...plan, children: plan.children.map((child) => rewrite(child, options)) };
        }
        case 'constant': {
            return plan;
        }
        default: {
            // an elemMatch interior binds its leaves to one element: a
            // claimed key there is the adapter's to refuse.
            return lowerKeyLeaf(plan, options) ?? plan;
        }
    }
}

/**
 * Plan a filter of a read (`planCondition()` with the read's case
 * policy), every leaf on a claimed key whose resolver answers a
 * condition (`IKeyResolver.condition`) replaced by that condition, for
 * the adapter to render like any other filter: one pre-pass for every
 * adapter, before its own pipeline (negation distribution,
 * interpretation). Each answer is asked for the positive leaf (`ne`,
 * `nin` and a `not()` around a leaf arrive as `eq`, `in` and the leaf),
 * placed at the key's relation path, compared by the case policy of the
 * key, holding on records that exist on a relation path (a key of an
 * absent record is null: such a record takes the verdict of the
 * positive leaf for a null value) and negated with the null-inclusive
 * complement for a negated leaf. An empty `and()` stands for every record, an
 * empty `or()` for none. An answer that is no condition, reads a
 * claimed key, crosses a to-many relation (`isToMany`) or holds a
 * condition of the application's own class is a server configuration
 * fault (`featureUnsupported('filters:key-resolver-condition')`). A leaf
 * on a key whose resolver answers none stays for the adapter's fragment
 * (`filterKey()`). Undefined for a filter without a leaf.
 */
export function planKeyFilters<CONTEXT>(
    condition: ICondition,
    options: KeyFilterOptions<CONTEXT>,
) : ConditionPlan | undefined {
    const plan = planCondition(condition, { caseSensitive: options.caseSensitive });

    if (!plan) {
        return undefined;
    }

    if (!options.resolve) {
        return plan;
    }

    return rewrite(plan, options);
}
