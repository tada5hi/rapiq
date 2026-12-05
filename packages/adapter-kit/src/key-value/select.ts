/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoadRequest, ScopedKey } from '@rapiq/core';
import type { KeyValueMount } from './mount';
import type { KeyValueSelection } from './types';

/**
 * The distinct stored names `mount` serves among `keys`.
 */
function resolveNames(mount: KeyValueMount, keys: ScopedKey[]) : string[] {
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
 * Pick what one key-value source loads for a record read, by the rules
 * every adapter shares, one selection per scope with anything to load:
 *
 * - A flat source loads the names the request includes in a scope; with
 *   none, a scope the read returns without a fieldset
 *   (`request.scopes`) loads every served name minus the excluded; a
 *   scope narrowed to other fields, or only joined for a filter, loads
 *   nothing.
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
 * `request.keys` are the keys of the fieldset the source claims. The
 * scopes of `request.scopes` are kept where `serves` confirms the
 * source serves them; a scope of a claimed key is served by definition.
 * Scopes come in order: the root, `request.scopes`, then the scopes of
 * the keys.
 */
export function selectKeyValueReads(
    mount: KeyValueMount,
    request: KeyLoadRequest,
    serves: (scope: string) => boolean,
) : KeyValueSelection[] {
    const eligible = (scope: string) => request.keys.some((key) => key.scope === scope) ||
        (request.scopes.includes(scope) && serves(scope));
    const scopes = [...new Set(['', ...request.scopes, ...request.keys.map((key) => key.scope)])]
        .filter(eligible);

    const output : KeyValueSelection[] = [];

    for (const scope of scopes) {
        const keys = request.keys.filter((key) => key.scope === scope);
        const selection = typeof mount.prefix === 'undefined' ?
            selectFlat(mount, mount.names, scope, keys, request.scopes.includes(scope)) :
            selectPrefix(mount, mount.prefix, scope, keys);

        if (selection) {
            output.push(selection);
        }
    }

    return output;
}

function selectFlat(
    mount: KeyValueMount,
    served: string[],
    scope: string,
    keys: ScopedKey[],
    whole: boolean,
) : KeyValueSelection | undefined {
    const includes = keys.filter((key) => !key.excluded);

    if (includes.length > 0) {
        const names = resolveNames(mount, includes);

        return names.length > 0 ? { scope, names } : undefined;
    }

    if (!whole) {
        return undefined;
    }

    const excluded = resolveNames(mount, keys);
    const names = served.filter((name) => !excluded.includes(name));

    // every served name excluded: nothing to load, rather than a load
    // without a name restriction.
    return names.length > 0 ? { scope, names } : undefined;
}

function selectPrefix(
    mount: KeyValueMount,
    prefix: string,
    scope: string,
    keys: ScopedKey[],
) : KeyValueSelection | undefined {
    const includes = keys.filter((key) => !key.excluded);

    const whole = includes.some((key) => key.name === prefix);

    if (whole) {
        const excluded = resolveNames(mount, keys.filter((key) => key.excluded));

        return {
            scope,
            names: undefined,
            ...(excluded.length > 0 ? { excluded } : {}),
        };
    }

    const names = resolveNames(mount, includes);

    return names.length > 0 ? { scope, names } : undefined;
}
