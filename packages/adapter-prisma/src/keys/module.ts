/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject, toIssuePath } from '@rapiq/core';
import type { Args } from '../adapter/types';

/**
 * The entry of `relation` in the `select` or `include` of a level.
 */
function readEntry(level: Record<string, any>, relation: string) : unknown {
    const select = isObject(level.select) ? level.select[relation] : undefined;

    if (typeof select !== 'undefined') {
        return select;
    }

    return isObject(level.include) ? level.include[relation] : undefined;
}

/**
 * Whether the caller's `base` selects the relation `relation` of the
 * records of `scope` itself (`select` or `include`, at any depth): a key
 * load of it would replace that selection and `hydrate` remove it.
 *
 * @internal
 */
export function isRelationSelected(base: Args | undefined, scope: string, relation: string) : boolean {
    let level : unknown = base;

    for (const segment of toIssuePath(scope)) {
        if (!isObject(level)) {
            return false;
        }

        level = readEntry(level, segment);
    }

    if (!isObject(level)) {
        return false;
    }

    const entry = readEntry(level, relation);

    return typeof entry !== 'undefined' && entry !== false;
}
