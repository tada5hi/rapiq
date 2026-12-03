/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueMount } from './types';

/**
 * Mount each stored key as a flat property of the entity under the same name.
 */
export function flat(names: string[]): KeyValueMount {
    const served = [...names];

    return {
        resolve: (key) => (served.includes(key) ? key : undefined),
        apply: (entity, values) => {
            for (const [key, value] of Object.entries(values)) {
                // assigning `__proto__` would run the prototype setter
                // and replace the entity's prototype.
                if (key === '__proto__') {
                    Object.defineProperty(entity, key, {
                        value,
                        enumerable: true,
                        writable: true,
                        configurable: true,
                    });

                    continue;
                }

                entity[key] = value;
            }
        },
        names: served,
    };
}
