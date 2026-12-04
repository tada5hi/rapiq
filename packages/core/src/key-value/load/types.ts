/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IRelation } from '../../parameter';
import type { ObjectLiteral } from '../../types';
import type { KeyValueSelection } from '../registry';
import type { KeyValueSource } from '../types';

/**
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export type KeyValueLoadOptions = {
    /**
     * The included relations: a nested mount serving one loads its
     * whole map (minus the excluded), through the relation's deferred
     * key gate (`keyValueGate`).
     */
    relations?: Pick<IRelation, 'name' | 'keyValueGate'>[],
    /**
     * The included relation paths: a scope among them whose fieldset
     * is not narrowed loads every served name of its sources. Default:
     * the names of `relations`.
     */
    scopes?: string[],
    /**
     * Whether the adapter projects a scope (`''` = the root) sparsely
     * for the fieldset. Default: the root by any non-excluded field, a
     * relation path by a non-excluded field directly below it.
     */
    narrowed?: (scope: string) => boolean,
};

/**
 * How the rows of a key-value source are read off the records of a
 * scope.
 *
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export type KeyValueHydrateOptions<T extends KeyValueSource = KeyValueSource> = {
    /**
     * The rows of `source` hanging off `entity`.
     */
    rowsOf: (source: T, entity: ObjectLiteral) => ObjectLiteral[],
    /**
     * The stored name of a row of `source`.
     */
    nameOf: (source: T, row: ObjectLiteral) => string,
    /**
     * Called once the values of `selection` are mounted onto
     * `entities`, the records of its scope.
     */
    mounted?: (selection: KeyValueSelection<T>, entities: ObjectLiteral[]) => void,
};
