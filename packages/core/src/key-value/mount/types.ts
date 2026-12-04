/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '../../types';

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
    /**
     * The root relation the mount serves as a whole (set by
     * `nestedKeyValueMount()`): the relation is not joined, its keys
     * resolve as `<relation>.<key>` and an include loads every row.
     */
    relation?: string,
};
