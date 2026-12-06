/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject, toIssuePath } from '@rapiq/core';
import type { FindManyConfig } from '../adapter/types';

/**
 * The `with` entry of `relation` of a level.
 */
function readEntry(level: Record<string, any>, relation: string) : unknown {
    return isObject(level.with) ? level.with[relation] : undefined;
}

/**
 * Whether the caller's `base` loads the relation `relation` of the
 * records of `scope` itself (`with`, at any depth): a key load of it
 * would replace that entry and `hydrate` remove it.
 *
 * @internal
 */
export function isRelationSelected(base: FindManyConfig | undefined, scope: string, relation: string) : boolean {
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

/**
 * Whether the caller's `base` selects the column `column` of the records
 * of `scope` itself (`columns`, at any depth): a column a key load
 * requires stays on the records then.
 *
 * @internal
 */
export function isColumnSelected(base: FindManyConfig | undefined, scope: string, column: string) : boolean {
    let level : unknown = base;

    for (const segment of toIssuePath(scope)) {
        if (!isObject(level)) {
            return false;
        }

        level = readEntry(level, segment);
    }

    return isObject(level) && isObject(level.columns) && level.columns[column] === true;
}
