/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueLoad, KeyValueSelection, KeyValueSourceOptions } from '@rapiq/adapter-kit';
import type { KeyRead, KeyValueGate, ObjectLiteral } from '@rapiq/core';
import type { SqlKeyLoad } from '../keys';

/**
 * A table of `(name, value)` rows serving keys of the records it hangs
 * off: either the flat names `keys` (`locale`) or every key below the
 * wildcard `prefix` (`attributes` for `'attributes.*'`).
 */
export type KeyTableResolverOptions<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueSourceOptions<ROW> & {
    /**
     * The table name (`schema.table` for a schema-qualified one).
     */
    table: string,
    /**
     * The column naming the parent record of a row.
     */
    foreignKey: string,
    /**
     * The property of the parent records the foreign key references.
     * Default: `id`.
     */
    parentKey?: string,
    /**
     * The relation paths whose records own the rows (dotted for a deeper
     * one, e.g. `session.user`; `''` for the query root): a key is served
     * as `<path>.<key>` (`<key>` at the root), correlated on that
     * relation's alias and parent key. Default: `['']`, the query root
     * only.
     */
    paths?: string[],
};

/**
 * A load of a key table resolver: the statement of the adapter's
 * `SqlFragments.loads` and the selection its rows mount by.
 */
export type KeyTableLoad = SqlKeyLoad & KeyValueLoad;

/**
 * A read carrying the deferred check of an included key-value relation.
 *
 * @internal
 */
export type KeyValueRelationRead = KeyRead & {
    keyValueGate?: KeyValueGate,
};

/**
 * A selection carrying the deferred check of the whole read of an
 * included key-value relation.
 *
 * @internal
 */
export type KeyValueRelationSelection = KeyValueSelection & {
    keyValueGate?: KeyValueGate,
};
