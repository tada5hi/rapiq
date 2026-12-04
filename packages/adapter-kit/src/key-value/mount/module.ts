/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    isFreeFormKeyValid,
    isObject,
    isWildcardPrefixValid,
    toIssuePath,
} from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { KeyValueMount } from './types';

/**
 * Assign `value` as an own property: assigning `__proto__` would run
 * the prototype setter and replace the target's prototype.
 */
function assignOwn(target: ObjectLiteral, key: string, value: unknown) : void {
    if (key === '__proto__') {
        Object.defineProperty(target, key, {
            value,
            enumerable: true,
            writable: true,
            configurable: true,
        });

        return;
    }

    target[key] = value;
}

/**
 * Mount each stored name as a flat property of the entity under the
 * same name (`locale`). Each name is one free-form key segment
 * (`isFreeFormKeyValid()`, undotted: a dotted name addresses a relation
 * path); any other is a configuration fault
 * (`featureUnsupported('key-value:key')`).
 */
export function flatKeyValueMount(names: string[]) : KeyValueMount {
    for (const name of names) {
        if (!isFreeFormKeyValid(name) || toIssuePath(name).length !== 1) {
            throw AdapterError.featureUnsupported(
                'key-value:key',
                `The key-value key ${JSON.stringify(name)} is no valid undotted key.`,
            );
        }
    }

    const served = [...names];

    return {
        resolve: (name) => (served.includes(name) ? name : undefined),
        apply: (entity, values) => {
            for (const [key, value] of Object.entries(values)) {
                assignOwn(entity, key, value);
            }
        },
        names: served,
    };
}

/**
 * Mount the stored names as a map under the wildcard prefix `prefix`
 * (`'attributes.*'` allowed): `<prefix>.<key>` resolves to the stored
 * name `<key>`, dots kept. `prefix` must be a valid wildcard prefix of a
 * schema (`isWildcardPrefixValid()`: one undotted, non-reserved property
 * name), else it is a configuration fault
 * (`featureUnsupported('key-value:prefix')`). A map the mount wrote in
 * the current hydration round is extended by a later mount of the same
 * entity in that round (an entity two scopes of a read reach carries
 * the keys of both); any other is replaced, so a repeated load drops
 * the keys its rows no longer hold.
 */
export function prefixKeyValueMount(prefix: string) : KeyValueMount {
    if (!isWildcardPrefixValid(prefix)) {
        throw AdapterError.featureUnsupported(
            'key-value:prefix',
            `The key-value prefix ${JSON.stringify(prefix)} is no valid wildcard prefix.`,
        );
    }

    const head = `${prefix}.`;

    return {
        resolve: (name) => {
            if (!name.startsWith(head) || name.length === head.length) {
                return undefined;
            }

            return name.substring(head.length);
        },
        apply: (entity, values, round) => {
            const existing = entity[prefix];
            const map : ObjectLiteral = isObject(existing) && round && round.has(existing) ?
                existing :
                {};

            for (const [key, value] of Object.entries(values)) {
                assignOwn(map, key, value);
            }

            if (map === existing) {
                return;
            }

            round?.add(map);
            entity[prefix] = map;
        },
        prefix,
    };
}

/**
 * Whether `mount` serves the name `name` of a scope: a name it resolves,
 * or for a prefix mount the prefix itself (a whole-prefix read).
 *
 * @internal
 */
export function isKeyValueMountName(mount: KeyValueMount, name: string) : boolean {
    if (typeof mount.prefix !== 'undefined' && name === mount.prefix) {
        return true;
    }

    return typeof mount.resolve(name) !== 'undefined';
}
