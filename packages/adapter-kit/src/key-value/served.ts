/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueMount } from './mount';
import type { ServedKeys } from './types';

/**
 * The keys the mounts of one owner serve, as a check of a schema against
 * the owner reads them: a name a flat mount lists, `<prefix>.<key>` of a
 * prefix mount (dots kept), and a prefix itself, which is served as a
 * whole map.
 */
export function createServedKeys(mounts: KeyValueMount[]) : ServedKeys {
    return {
        has: (key) => mounts.some((mount) => typeof mount.resolve(key) !== 'undefined'),
        hasPrefix: (name) => mounts.some((mount) => mount.prefix === name),
    };
}
