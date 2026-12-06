/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '../../types';
import { projectKeyRead } from '../mount';
import type { KeyLoaded, SchemaKey } from '../types';
import { applyValue, defineKeyResolverBase } from './helpers';
import type { ComputedKeyOptions, GenericKeyLoad, GenericKeyResolver } from './types';

/**
 * A key computed from the columns of its records, as a generic
 * resolver every adapter runs: `name` is the key (`fullName`), or
 * `'<prefix>.*'` for a map of keys below `prefix`, in which case
 * `compute` answers the map (`{ contact, label }`). The adapter reads
 * the columns `requires` names with the records (and drops them again
 * when the request did not ask for them), then mounts what `compute`
 * answers for each record. Without `condition` no filter reads the key
 * (`filters:key-resolver`, a 400); with one, it is the resolver's
 * `condition`, the condition a filter leaf on the key stands for (see
 * {@link ComputedKeyOptions.condition}). The answer is a plain object with
 * own members, so a copy (`{ ...key }`) is the same resolver.
 */
export function defineComputedKey<RECORD extends ObjectLiteral = ObjectLiteral>(
    options: ComputedKeyOptions<RECORD>,
) : GenericKeyResolver {
    const requires = Object.freeze([...options.requires || []]);
    const base = defineKeyResolverBase(options.name);

    return {
        ...base,
        ...(options.condition ?
            { condition: (_key: SchemaKey, plan) => options.condition!(plan) }            :
            {}
        ),
        planLoads: (request) => {
            const projection = projectKeyRead(base.keyMount, request);

            if (!projection) {
                return [];
            }

            const load : GenericKeyLoad = {
                requires: [...requires],
                projection,
                ...(projection.names ? { names: projection.names } : {}),
            };

            return [load];
        },
        mount: (entities, loaded: KeyLoaded) => {
            const { projection } = loaded.load as GenericKeyLoad;

            for (const entity of entities) {
                applyValue(base.keyMount, entity, projection, options.compute(entity as RECORD), loaded.round);
            }
        },
    };
}

