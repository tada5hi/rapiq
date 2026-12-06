/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoadRequest, SchemaKey } from '@rapiq/core';
import type { KeyValueMount } from './mount';
import type { KeyValueSelection } from './types';

/**
 * The distinct stored names `mount` serves among `keys`.
 */
function resolveNames(mount: KeyValueMount, keys: SchemaKey[]) : string[] {
    const names : string[] = [];

    for (const key of keys) {
        const stored = mount.resolve(key.name);

        if (typeof stored !== 'undefined' && !names.includes(stored)) {
            names.push(stored);
        }
    }

    return names;
}

/**
 * Pick what one key-value source loads for the records at one relation
 * path of a record read, by the rules every adapter shares; undefined
 * when it loads nothing there:
 *
 * - A flat source loads the names the request includes; with none, the
 *   records read without a fieldset (`request.whole`) load every served
 *   name minus the excluded; records narrowed to other fields, or only
 *   joined for a filter, load nothing.
 * - A prefix source loads every key of a whole-prefix read (`<prefix>`
 *   included); the excluded names ride along for the mount to skip.
 *   The read's name suffix condition stays out of the selection: the
 *   consumer's post-fetch pass enforces it. Otherwise it loads the keys
 *   the request includes; a read without a fieldset never loads a
 *   prefix.
 *
 * A load narrows only by the positive `names` of a selection, a superset
 * of what the mount takes under any collation (the mount takes only the
 * exact names). A negation (the excluded names, a name suffix condition)
 * never narrows a load: under a case-insensitive collation or `LIKE` it
 * would drop a case variant (`SALARY`, `APP.secret`) the case-sensitive
 * mount and post-fetch pass keep.
 *
 * `request.keys` are the keys of the fieldset the source claims at the
 * path.
 */
export function selectKeyValueRead(
    mount: KeyValueMount,
    request: KeyLoadRequest,
) : KeyValueSelection | undefined {
    return typeof mount.prefix === 'undefined' ?
        selectFlat(mount, mount.names, request.keys, request.whole) :
        selectPrefix(mount, mount.prefix, request.keys);
}

function selectFlat(
    mount: KeyValueMount,
    served: string[],
    keys: SchemaKey[],
    whole: boolean,
) : KeyValueSelection | undefined {
    const includes = keys.filter((key) => !key.excluded);

    if (includes.length > 0) {
        const names = resolveNames(mount, includes);

        return names.length > 0 ? { names } : undefined;
    }

    if (!whole) {
        return undefined;
    }

    const excluded = resolveNames(mount, keys);
    const names = served.filter((name) => !excluded.includes(name));

    // every served name excluded: nothing to load, rather than a load
    // without a name restriction.
    return names.length > 0 ? { names } : undefined;
}

function selectPrefix(
    mount: KeyValueMount,
    prefix: string,
    keys: SchemaKey[],
) : KeyValueSelection | undefined {
    const includes = keys.filter((key) => !key.excluded);

    const whole = includes.some((key) => key.name === prefix);

    if (whole) {
        const excluded = resolveNames(mount, keys.filter((key) => key.excluded));

        return {
            names: undefined,
            ...(excluded.length > 0 ? { excluded } : {}),
        };
    }

    const names = resolveNames(mount, includes);

    return names.length > 0 ? { names } : undefined;
}
