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
    SchemaKey,
} from '@rapiq/core';
import {
    AdapterError,
    Filter,
    Filters,
    ITSELF,
    collectConditionFields,
    isFilter,
    isFilters,
    not,
    stringifyKey,
} from '@rapiq/core';

/**
 * What a filter leaf on `key`, a key `resolver` claims, stands for
 * (`IKeyResolver.filter`): a backend fragment, or a condition on the
 * records of the key's schema for {@link placeKeyCondition}. A resolver
 * without `filter` serves keys no filter reads: the leaf is refused with
 * `AdapterError.keyResolverUnsupported('filters', <key>)`, traced at the
 * key the request named (`path` of its records and the name joined), so
 * it is answered with a 400.
 */
export function filterKey<CONTEXT, FRAGMENT>(
    resolver: Pick<IKeyResolver<CONTEXT, FRAGMENT>, 'filter'>,
    key: SchemaKey,
    plan: ConditionPlan,
    context: CONTEXT,
    path: string,
) : FRAGMENT | ICondition {
    if (!resolver.filter) {
        throw AdapterError.keyResolverUnsupported('filters', stringifyKey({ path, name: key.name }));
    }

    return resolver.filter(key, plan, context);
}

/**
 * Whether a filter leaf is negated: `ne`, `nin` and a `not()` around a
 * leaf, which a condition answers positively.
 */
export function isPlanNegated(plan: ConditionPlan) : boolean {
    return 'negated' in plan && plan.negated === true;
}

/**
 * The refusal of a condition a key resolver answered that no adapter
 * can place: one reading a claimed key (no key resolves through
 * another), or a condition of the application's own.
 */
function refuseCondition(key: string, reason: string) : AdapterError {
    return AdapterError.featureUnsupported(
        'filters:key-resolver-condition',
        `The condition a key resolver answered for ${key} ${reason}.`,
    );
}

/**
 * The fields of `condition` at the relation path `path`: a condition on
 * the records of a key's schema, on the records the path reaches. An
 * `elemMatch` keeps the fields of its interior, relative to the element.
 */
function placeAt(condition: ICondition, path: string, key: string) : ICondition {
    if (isFilters(condition)) {
        return new Filters(
            condition.operator,
            condition.value.map((child) => placeAt(child, path, key)),
            { preserved: condition.preserved },
        );
    }

    if (isFilter(condition)) {
        if (path.length === 0 || condition.field === ITSELF) {
            return condition;
        }

        return new Filter(condition.operator, `${path}.${condition.field}`, condition.value, { preserved: condition.preserved });
    }

    throw refuseCondition(key, 'is no filter or group of filters');
}

/**
 * Place the condition a key resolver answered for a filter leaf on a key
 * (`name` at the relation path `path` of its records): its fields are
 * columns of those records, so each is placed at `path` (`age` of a user
 * becomes `user.age` for `user.isAdult` in an items query). A condition
 * answers the positive leaf: a negated one (`negated`, see
 * {@link isPlanNegated}) is negated with `not()`, the null-inclusive
 * complement. The adapter renders the answer like any other filter. A
 * condition reading a claimed key (`isClaimed`: a field by its name from
 * the root) or of the application's own is a server configuration fault
 * (`featureUnsupported('filters:key-resolver-condition')`, no trace).
 */
export function placeKeyCondition(
    condition: ICondition,
    options: {
        path: string,
        name: string,
        negated: boolean,
        isClaimed: (name: string) => boolean,
    },
) : ICondition {
    const key = stringifyKey({ path: options.path, name: options.name });
    const placed = placeAt(condition, options.path, key);

    for (const field of collectConditionFields(placed)) {
        if (options.isClaimed(field)) {
            throw refuseCondition(key, `reads the claimed key ${field}`);
        }
    }

    return options.negated ? not(placed) : placed;
}
