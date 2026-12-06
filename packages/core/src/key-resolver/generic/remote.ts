/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '../../errors';
import type { ObjectLiteral } from '../../types';
import { isPromiseLike } from '../../utils';
import { encodeReference, projectKeyRead } from '../mount';
import type { KeyLoaded } from '../types';
import { applyValue, defineKeyResolverBase } from './helpers';
import type { GenericKeyLoad, GenericKeyResolver, RemoteKeyOptions } from './types';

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
 * A key read from another source, as a generic resolver every adapter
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
export function defineRemoteKey(options: RemoteKeyOptions) : GenericKeyResolver {
    const reference = typeof options.reference === 'undefined' || typeof options.reference === 'string' ?
        options.reference ?? 'id' :
        Object.freeze([...options.reference]);

    const base = defineKeyResolverBase(options.name);

    return {
        ...base,
        planLoads: (request) => {
            const projection = projectKeyRead(base.keyMount, request);

            if (!projection) {
                return [];
            }

            const load : GenericKeyLoad = {
                reference: typeof reference === 'string' ? reference : [...reference],
                projection,
                ...(projection.names ? { names: projection.names } : {}),
                fetch: (references) => {
                    const answer = options.fetch(references);

                    return isPromiseLike(answer) ?
                        Promise.resolve(answer).then((map) => toRows(map)) :
                        toRows(answer);
                },
            };

            return [load];
        },
        mount: (entities, loaded: KeyLoaded) => {
            const { projection } = loaded.load as GenericKeyLoad;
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

                applyValue(base.keyMount, entity, projection, value, loaded.round);
            }
        },
    };
}
