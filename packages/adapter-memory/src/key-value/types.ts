/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueLoad, KeyValueSourceOptions } from '@rapiq/adapter-kit';
import type { ObjectLiteral } from '@rapiq/core';
import type { MemoryKeyLoad } from '../keys';

/**
 * `(name, value)` rows held in memory serving keys of the records they
 * hang off: either the flat names `keys` (`locale`) or every key below
 * the wildcard `prefix` (`attributes` for `'attributes.*'`). Row
 * properties are named as on the rows (`foreignKey`, `keyColumn` default
 * `name`, `valueColumn` default `value`, the fields of `condition`).
 */
export type KeyRowsResolverOptions<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueSourceOptions<ROW> & {
    /**
     * The rows. They are read on every evaluation, never copied.
     */
    rows: ROW[],
    /**
     * The row property naming the parent record of a row.
     */
    foreignKey: string,
    /**
     * The property of the parent records the foreign key references:
     * the reference of the loads. Default: `id`.
     */
    reference?: string,
    /**
     * The relation paths whose records own the rows (dotted for a deeper
     * one, e.g. `session.user`; `''` for the query root): a key is served
     * as `<path>.<key>` (`<key>` at the root). Default: `['']`, the root
     * only.
     */
    paths?: string[],
};

/**
 * A load of a key rows resolver: the rows of its selection for the
 * references of its scope.
 */
export type KeyRowsLoad = MemoryKeyLoad & KeyValueLoad;
