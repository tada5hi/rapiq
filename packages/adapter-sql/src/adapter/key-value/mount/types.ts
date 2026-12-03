/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';

export type KeyValueMount = {
    /**
     * Maps a requested name to the stored key, or undefined when the
     * mount does not serve it.
     */
    resolve: (key: string) => string | undefined,
    /**
     * Writes the decoded values (name -> value) onto the entity.
     */
    apply: (entity: ObjectLiteral, values: Record<string, unknown>) => void,
    /**
     * The names the mount serves, when it is a closed set.
     */
    names?: string[],
};
