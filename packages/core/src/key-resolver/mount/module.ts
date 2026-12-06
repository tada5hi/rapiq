/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '../../errors';
import type { ObjectLiteral } from '../../types';
import { isObject, toIssuePath } from '../../utils';
import { isFreeFormKeyValid, isWildcardPrefixValid } from '../../utils/wildcard';
import type { KeyLoadRequest, SchemaKey } from '../types';
import type { KeyMount, KeyProjection } from './types';

/**
 * The brand of a map a prefix mount wrote, shared by every copy of the
 * package.
 */
const KEY_MAP = Symbol.for('@rapiq/core/key-map');

/**
 * Whether `input` is a map a prefix mount wrote
 * (`prefixKeyMount()`), of this or another copy of the package: its
 * keys are literal entries (`app.theme` for `attributes.app.theme`) of
 * the record carrying it. The post-fetch pass reads a named key's
 * field condition through it: judged on that record, a failing one
 * removes the entry.
 */
export function isKeyMap(input: unknown) : input is ObjectLiteral {
    return isObject(input) && (input as Record<symbol, unknown>)[KEY_MAP] === true;
}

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
 * (`featureUnsupported('key-resolver:name')`).
 */
export function flatKeyMount(names: string[]) : KeyMount {
    for (const name of names) {
        if (!isFreeFormKeyValid(name) || toIssuePath(name).length !== 1) {
            throw AdapterError.featureUnsupported(
                'key-resolver:name',
                `The key ${JSON.stringify(name)} is no valid undotted key.`,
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
 * (`featureUnsupported('key-resolver:name')`). A map the mount wrote in
 * the current hydration round is extended by a later mount of the same
 * entity in that round (an entity two relation paths of a read reach
 * carries the keys of both); any other is replaced, so a repeated load
 * drops the keys its rows no longer hold.
 */
export function prefixKeyMount(prefix: string) : KeyMount {
    if (!isWildcardPrefixValid(prefix)) {
        throw AdapterError.featureUnsupported(
            'key-resolver:name',
            `The key prefix ${JSON.stringify(prefix)} is no valid wildcard prefix.`,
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
            let map : ObjectLiteral;

            if (isObject(existing) && round && round.has(existing)) {
                map = existing;
            } else {
                // a non-enumerable brand: a copy, a comparison or a
                // serialization of the map never sees it.
                map = {};
                Object.defineProperty(map, KEY_MAP, { value: true });
            }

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
 * Whether `mount` serves the name `name` of a record: a name it resolves,
 * or for a prefix mount the prefix itself (a whole-prefix read).
 */
export function isKeyMountName(mount: KeyMount, name: string) : boolean {
    if (typeof mount.prefix !== 'undefined' && name === mount.prefix) {
        return true;
    }

    return typeof mount.resolve(name) !== 'undefined';
}

/**
 * The distinct stored names `mount` serves among `keys`.
 */
function resolveNames(mount: KeyMount, keys: SchemaKey[]) : string[] {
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
 * Pick what one resolver serving the names of `mount` loads for the
 * records at one relation path of a record read, by the rules every
 * adapter shares; undefined when it loads nothing there:
 *
 * - A flat mount loads the names the request includes; with none, the
 *   records read without a fieldset (`request.whole`) load every served
 *   name minus the excluded; records narrowed to other fields, or only
 *   joined for a filter, load nothing.
 * - A prefix mount loads every key of a whole-prefix read (`<prefix>`
 *   included); the excluded names ride along for the mount to skip.
 *   The read's name suffix condition stays out of the projection: the
 *   consumer's post-fetch pass enforces it. Otherwise it loads the keys
 *   the request includes; a read without a fieldset never loads a
 *   prefix.
 *
 * A load narrows only by the positive `names` of a projection, a superset
 * of what the mount takes under any collation (the mount takes only the
 * exact names). A negation (the excluded names, a name suffix condition)
 * never narrows a load: under a case-insensitive collation or `LIKE` it
 * would drop a case variant (`SALARY`, `APP.secret`) the case-sensitive
 * mount and post-fetch pass keep.
 *
 * `request.keys` are the keys of the fieldset the resolver claims at
 * the path.
 */
export function projectKeyRead(
    mount: KeyMount,
    request: KeyLoadRequest,
) : KeyProjection | undefined {
    return typeof mount.prefix === 'undefined' ?
        projectFlat(mount, mount.names, request.keys, request.whole) :
        projectPrefix(mount, mount.prefix, request.keys);
}

function projectFlat(
    mount: KeyMount,
    served: string[],
    keys: SchemaKey[],
    whole: boolean,
) : KeyProjection | undefined {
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

function projectPrefix(
    mount: KeyMount,
    prefix: string,
    keys: SchemaKey[],
) : KeyProjection | undefined {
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

/**
 * Two resolvers of one schema serving the key `name` is a server
 * configuration fault, not a client error.
 */
function overlap(name: string) : AdapterError {
    return AdapterError.featureUnsupported(
        'key-resolver:overlap',
        `Two key resolvers of one schema serve the key ${JSON.stringify(name)}.`,
    );
}

/**
 * Refuse a collision among the mounts of one schema, one per resolver
 * entry. Entries are told apart by position, never by mount identity:
 * two entries sharing one mount instance collide like any two.
 */
function assertGroup(mounts: KeyMount[], refuse: (name: string) => Error) : void {
    const others = (index: number) => mounts.filter((_, position) => position !== index);

    mounts.forEach((mount, index) => {
        // only a name its own mount also answers is a public name, and
        // only a public name another mount answers too collides.
        // Collisions among names no mount enumerates surface when a key
        // is resolved.
        for (const name of mount.names ?? []) {
            if (typeof mount.resolve(name) === 'undefined') {
                continue;
            }

            const shared = others(index).some((other) => typeof other.resolve(name) !== 'undefined');

            if (shared) {
                throw refuse(name);
            }
        }

        // a prefix mount serves its prefix as a whole: another mount
        // answering the prefix itself, or serving the same prefix, would
        // split one key between two resolvers.
        const { prefix } = mount;

        if (typeof prefix === 'undefined') {
            return;
        }

        const split = others(index).some((other) => typeof other.resolve(prefix) !== 'undefined' || other.prefix === prefix);

        if (split) {
            throw refuse(prefix);
        }
    });
}

/**
 * Refuse resolvers registered under one schema that serve one name
 * (`featureUnsupported('key-resolver:overlap')`, or the error `refuse`
 * answers for the name): two flat mounts listing a name, a flat mount listing a
 * prefix of another, or two mounts of one prefix. Each item is one
 * resolver, even when two share a mount instance.
 */
export function assertKeyMountOverlap(mounts: KeyMount[], refuse: (name: string) => Error = overlap) : void {
    assertGroup(mounts, refuse);
}

/**
 * The bytes of a binary value as hex.
 */
function toHex(value: Uint8Array) : string {
    let output = '';

    for (const byte of value) {
        output += byte.toString(16).padStart(2, '0');
    }

    return output;
}

/**
 * The form a reference value is compared in, tagged by its type, so
 * values of different types never meet (`1` and `'1'`, `1n` and `1`, a
 * date and its ISO string, a binary and its hex string) while equal
 * dates, binaries and bigints do. `widen` lets a numeric or binary value
 * meet its string form: a stored row's foreign key is another column
 * than the reference it points at, and a driver may hand the same id back
 * as a number on one side and a string on the other (a pg int4 primary
 * key next to an int8 foreign key). Undefined for a value of any other
 * type (an object, an array).
 *
 * @experimental
 */
export function encodeReference(value: unknown, widen = false) : string | undefined {
    if (value instanceof Date) {
        return `d${String(value.getTime())}`;
    }

    if (value instanceof Uint8Array) {
        return widen ? `s${toHex(value)}` : `x${toHex(value)}`;
    }

    switch (typeof value) {
        case 'string':
            return `s${value}`;
        case 'number':
            return widen ? `s${String(value)}` : `n${String(value)}`;
        case 'bigint':
            return widen ? `s${String(value)}` : `i${String(value)}`;
        case 'boolean':
            return `b${String(value)}`;
        default:
            return undefined;
    }
}

