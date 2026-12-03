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
            Object.assign(entity, values);
        },
        names: served,
    };
}
