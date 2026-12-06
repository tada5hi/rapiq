/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '../errors';
import type { ObjectLiteral } from '../types';
import { isObject, isPromiseLike, toIssuePath } from '../utils';
import {
    getWildcardPrefix,
    isFreeFormKeyValid,
    isWildcardKey,
    isWildcardPrefixValid,
} from '../utils/wildcard';
import {
    assertKeyValueOverlap,
    encodeReference,
    flatKeyValueMount,
    isKeyValueMountName,
    prefixKeyValueMount,
    selectKeyValueRead,
} from './mount';
import type {
    ComputedKeyOptions,
    KeyLoad,
    KeyLoadRequest,
    KeyLoaded,
    KeyValueMount,
    KeyValueSelection,
    PortableKeyResolver,
    RemoteKeyOptions,
    SchemaKey,
} from './types';

/**
 * A load of a portable resolver: the selection of names it mounts (also
 * the `names` a load statement of `@rapiq/adapter-sql` reports), the
 * columns a computed key requires, or the reference and the fetch of a
 * remote key.
 */
type PortableKeyLoad = KeyLoad & {
    selection: KeyValueSelection,
    names?: string[],
};

/**
 * The mount of a key name: one flat property, or a map under the prefix
 * of a `'<prefix>.*'` name. A name that is neither one undotted key
 * (`fullName`) nor a wildcard prefix (`'weather.*'`) addresses a relation
 * path: a server configuration fault
 * (`featureUnsupported('key-resolver:name')`).
 */
function createMount(name: string) : KeyValueMount {
    const valid = isWildcardKey(name) ?
        isWildcardPrefixValid(getWildcardPrefix(name)!) :
        isFreeFormKeyValid(name) && toIssuePath(name).length === 1;

    if (!valid) {
        throw AdapterError.featureUnsupported(
            'key-resolver:name',
            `The key ${JSON.stringify(name)} is neither an undotted key nor a wildcard prefix ('<prefix>.*').`,
        );
    }

    return isWildcardKey(name) ?
        prefixKeyValueMount(getWildcardPrefix(name)!) :
        flatKeyValueMount([name]);
}

/**
 * Mount `value`, the value of the key for `entity`, restricted to the
 * selected names and without the excluded ones: a flat name without a
 * value as `null`, a prefix as a map of its selected keys.
 */
function applyValue(
    mount: KeyValueMount,
    entity: ObjectLiteral,
    selection: KeyValueSelection,
    value: unknown,
    round: WeakSet<ObjectLiteral> | undefined,
) : void {
    // no prototype: a key such as `__proto__` stays an own property.
    const values : Record<string, unknown> = Object.create(null);

    if (typeof mount.prefix === 'undefined') {
        for (const name of selection.names || []) {
            values[name] = value ?? null;
        }
    } else if (isObject(value)) {
        for (const [name, item] of Object.entries(value)) {
            const selected = !selection.names || selection.names.includes(name);
            const excluded = !!selection.excluded && selection.excluded.includes(name);

            if (selected && !excluded) {
                values[name] = item;
            }
        }
    }

    mount.apply(entity, values, round);
}

/**
 * The members both portable resolvers share: the names they serve, the
 * overlap check against the other resolvers of their schema, and a load
 * per relation path whose fieldset selects any of their names.
 */
function createBase(mount: KeyValueMount) {
    return {
        keyMount: mount,
        has: (key: SchemaKey) => isKeyValueMountName(mount, key.name),
        // two resolvers of one schema serving one name
        // (`featureUnsupported('key-value:overlap')`).
        validate: (resolvers: readonly { keyMount?: KeyValueMount }[]) => {
            const mounts : KeyValueMount[] = [mount];

            for (const resolver of resolvers) {
                if (resolver.keyMount && resolver.keyMount !== mount) {
                    mounts.push(resolver.keyMount);
                }
            }

            assertKeyValueOverlap(mounts);
        },
        select: (request: KeyLoadRequest) => selectKeyValueRead(mount, request),
    };
}

/**
 * The rows of a fetch: one per reference of the map it answered; an
 * answer that is no map is a server configuration fault
 * (`featureUnsupported('key-resolver:fetch')`).
 */
function toRows(map: unknown) : ObjectLiteral[] {
    if (!(map instanceof Map)) {
        throw AdapterError.featureUnsupported(
            'key-resolver:fetch',
            'The fetch of a remote key answered no Map of the values per reference.',
        );
    }

    return [...map].map(([reference, value]) => ({ reference, value }));
}

/**
 * A key computed from the columns of its records, as a portable
 * resolver every adapter runs: `name` is the key (`fullName`), or
 * `'<prefix>.*'` for a map of keys below `prefix`, in which case
 * `compute` answers the map (`{ contact, label }`). The adapter reads
 * the columns `requires` names with the records (and drops them again
 * when the request did not ask for them), then mounts what `compute`
 * answers for each record. Without `filter` no filter reads the key
 * (`filters:key-resolver`, a 400); with one, it is the resolver's
 * `condition`, the condition a filter leaf on the key stands for (see
 * {@link ComputedKeyOptions.filter}). The answer is a plain object with
 * own members, so a copy (`{ ...key }`) is the same resolver.
 */
export function computedKey<RECORD extends ObjectLiteral = ObjectLiteral>(
    options: ComputedKeyOptions<RECORD>,
) : PortableKeyResolver {
    const { compute, filter } = options;
    const requires = Object.freeze([...options.requires || []]);
    const base = createBase(createMount(options.name));

    return {
        keyMount: base.keyMount,
        has: base.has,
        validate: base.validate,
        ...(filter ? { condition: (_key: SchemaKey, plan) => filter(plan) } : {}),
        planLoads: (request) => {
            const selection = base.select(request);

            if (!selection) {
                return [];
            }

            const load : PortableKeyLoad = {
                requires: [...requires],
                selection,
                ...(selection.names ? { names: selection.names } : {}),
            };

            return [load];
        },
        mount: (entities, loaded: KeyLoaded) => {
            const { selection } = loaded.load as PortableKeyLoad;

            for (const entity of entities) {
                applyValue(base.keyMount, entity, selection, compute(entity as RECORD), loaded.round);
            }
        },
    };
}

/**
 * A key read from another source, as a portable resolver every adapter
 * runs: `name` is the key (`temperature`), or `'<prefix>.*'` for a map
 * of keys below `prefix`. The adapter reads the `reference` columns of
 * the records (default: `id`, on every adapter), calls `fetch` once per
 * relation path with the distinct references (values for one column,
 * one object per distinct combination for several) and mounts the value
 * its `Map` holds for the reference of each record (a map of keys below
 * the prefix for a prefix name). A remote value is only known after the
 * records were read, so no filter reads the key (`filters:key-resolver`,
 * a 400). The answer is a plain object with own members, so a copy
 * (`{ ...key }`) is the same resolver.
 */
export function remoteKey(options: RemoteKeyOptions) : PortableKeyResolver {
    const { fetch } = options;
    const reference = typeof options.reference === 'undefined' || typeof options.reference === 'string' ?
        options.reference ?? 'id' :
        Object.freeze([...options.reference]);
    const base = createBase(createMount(options.name));

    return {
        keyMount: base.keyMount,
        has: base.has,
        validate: base.validate,
        planLoads: (request) => {
            const selection = base.select(request);

            if (!selection) {
                return [];
            }

            const load : PortableKeyLoad = {
                reference: typeof reference === 'string' ? reference : [...reference],
                selection,
                ...(selection.names ? { names: selection.names } : {}),
                fetch: (references) => {
                    const answer = fetch(references);

                    return isPromiseLike(answer) ?
                        Promise.resolve(answer).then((map) => toRows(map)) :
                        toRows(answer);
                },
            };

            return [load];
        },
        mount: (entities, loaded: KeyLoaded) => {
            const { selection } = loaded.load as PortableKeyLoad;
            // the fetched keys are the references the read compared, by
            // type and value (`1` and `'1'` apart, equal dates one): no
            // widening to a string form.
            const normalize = (value: unknown) => encodeReference(value) ?? value;
            const values = new Map<unknown, unknown>();

            for (const row of loaded.rows) {
                values.set(normalize(row.reference), row.value);
            }

            for (const entity of entities) {
                const id = loaded.referenceOf(entity);
                const value = id === null || typeof id === 'undefined' ?
                    undefined :
                    values.get(normalize(id));

                applyValue(base.keyMount, entity, selection, value, loaded.round);
            }
        },
    };
}
