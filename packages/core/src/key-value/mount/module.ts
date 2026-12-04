/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '../../errors';
import type { ObjectLiteral } from '../../types';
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
 * Mount each stored key as a flat property of the entity under the same name.
 * A dotted key is never served: it addresses a relation path.
 */
export function flatKeyValueMount(names: string[]): KeyValueMount {
    const served = [...names];

    return {
        resolve: (key) => (!key.includes('.') && served.includes(key) ? key : undefined),
        apply: (entity, values) => {
            for (const [key, value] of Object.entries(values)) {
                assignOwn(entity, key, value);
            }
        },
        names: served,
    };
}

/**
 * Mount the stored keys as a map under the root relation `relation`:
 * `<relation>.<key>` resolves to the stored key `<key>`, dots kept.
 * The relation is served entirely by the source, it is never joined.
 * `relation` must be a root relation (non-empty, undotted).
 */
export function nestedKeyValueMount(relation: string): KeyValueMount {
    // only a root relation can be key-value.
    if (relation.length === 0 || relation.includes('.')) {
        throw AdapterError.featureUnsupported('key-value:nested-relation');
    }

    const prefix = `${relation}.`;

    return {
        resolve: (key) => {
            if (!key.startsWith(prefix) || key.length === prefix.length) {
                return undefined;
            }

            return key.substring(prefix.length);
        },
        apply: (entity, values) => {
            const map : ObjectLiteral = {};

            for (const [key, value] of Object.entries(values)) {
                assignOwn(map, key, value);
            }

            assignOwn(entity, relation, map);
        },
        relation,
    };
}
