/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { MaybeAsync, ObjectLiteral } from '@rapiq/core';
import type { KeyLoad } from '../keys/types';
import type { KeyValueSelection } from '../key-value/types';

/**
 * A load of a declared key: the selection of names it mounts, the
 * columns a computed key requires, or the reference and the fetch of a
 * remote key (one row `{ reference, value }` per reference of the map it
 * answered).
 *
 * @internal
 */
export type DeclaredKeyLoad = KeyLoad & {
    selection: KeyValueSelection,
    /**
     * The names it mounts, undefined for every key below a prefix: the
     * `names` a load statement of `@rapiq/adapter-sql` reports.
     */
    names?: string[],
    fetch?(references: unknown[]): MaybeAsync<ObjectLiteral[]>,
};
