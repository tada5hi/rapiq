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
 * What a declared key reads of the context an adapter asks it in: the
 * relation path of its records (`''` for the root).
 */
export type DeclaredKeyContext = {
    path: string,
};

/**
 * A load of a declared key: the names it mounts, the columns a computed
 * key requires, or the reference and the fetch of a remote key (one row
 * `{ reference, value }` per reference of the map it answered).
 */
export type DeclaredKeyLoad = KeyLoad & {
    selection: KeyValueSelection,
    /**
     * The names it mounts; undefined for every key below a prefix.
     */
    names?: string[],
    fetch?(references: unknown[]): MaybeAsync<ObjectLiteral[]>,
};

export type DeclaredKeyResolverOptions = {
    /**
     * The primary key the adapter knows for the records at a relation
     * path (`''` for the root), the reference of a remote key that names
     * none; undefined without one, which reads `id`.
     */
    primaryKey?: (path: string) => string[] | undefined,
};
