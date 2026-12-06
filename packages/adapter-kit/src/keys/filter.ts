/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, IKeyResolver, SchemaKey } from '@rapiq/core';
import { AdapterError, stringifyKey } from '@rapiq/core';

/**
 * The backend fragment of a filter leaf on `key`, a key `resolver`
 * claims (`IKeyResolver.filter`). A resolver without `filter` serves
 * keys no filter reads: the leaf is refused with
 * `AdapterError.keyResolverUnsupported('filters', <key>)`, traced at the
 * key the request named (`path` of its records and the name joined), so
 * it is
 * answered with a 400.
 */
export function filterKey<CONTEXT, FRAGMENT>(
    resolver: Pick<IKeyResolver<CONTEXT, FRAGMENT>, 'filter'>,
    key: SchemaKey,
    plan: ConditionPlan,
    context: CONTEXT,
    path: string,
) : FRAGMENT {
    if (!resolver.filter) {
        throw AdapterError.keyResolverUnsupported('filters', stringifyKey({ path, name: key.name }));
    }

    return resolver.filter(key, plan, context);
}
