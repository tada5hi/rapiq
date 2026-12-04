/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import type { KeyLoad } from '../keys';
import type { KeyValueMount } from './mount';

/**
 * A filter operand in the form a key-value row stores it.
 */
export type KeyValueOperand = {
    /**
     * The stored value compared with the value column.
     */
    value: unknown,
    /**
     * A further condition on the row for this operand (e.g.
     * `eq('value_type', 'boolean')`), its fields columns of the rows.
     */
    condition?: ICondition,
};

/**
 * How a key-value source is declared: which names it serves and how its
 * rows read. Exactly one of `keys` and `prefix`.
 */
export type KeyValueSourceOptions<ROW extends ObjectLiteral = ObjectLiteral> = {
    /**
     * Flat names served as properties of the record (`locale`); a
     * requested name without a row mounts `null`.
     */
    keys?: string[],
    /**
     * A wildcard prefix (`attributes` for `'attributes.*'`): every key
     * below it, dots included, mounted as a map under the prefix; a
     * requested key without a row is absent.
     */
    prefix?: string,
    /**
     * The column holding the stored name. Default: `name`.
     */
    keyColumn?: string,
    /**
     * The column holding the stored value. Default: `value`.
     */
    valueColumn?: string,
    /**
     * The condition every row of the source satisfies (e.g.
     * `eq('kind', 'internal')`), its fields columns of the rows,
     * rendered by the plan rules of a filter and compared
     * case-sensitively. Rows outside it are invisible.
     */
    condition?: ICondition,
    /**
     * Turn a row into the value mounted on the record. Default: the
     * value column.
     */
    decode?: (row: ROW) => unknown,
    /**
     * Turn a filter operand into the stored form it is compared in,
     * `undefined` refusing it (`keyValueInvalid`, a client error).
     * Default: a string as it is, a finite number, a bigint or a boolean
     * as its string form, anything else refused.
     */
    encode?: (operand: unknown, name: string) => KeyValueOperand | undefined,
};

/**
 * A key-value source with its defaults applied.
 */
export type KeyValueSource<ROW extends ObjectLiteral = ObjectLiteral> = {
    mount: KeyValueMount,
    keyColumn: string,
    valueColumn: string,
    condition: ICondition | undefined,
    decode: (row: ROW) => unknown,
    encode: (operand: unknown, name: string) => KeyValueOperand | undefined,
};

/**
 * Which stored names a source loads for the records of one scope.
 */
export type KeyValueSelection = {
    /**
     * The relation path whose records the values mount onto (`''` for
     * the root).
     */
    scope: string,
    /**
     * The stored names to load, the only names a load may narrow by
     * (`in (<names>)`, a superset of the exact names under any
     * collation; the mount takes only the exact names); undefined loads
     * every row.
     */
    names: string[] | undefined,
    /**
     * Stored names the request excluded, set only when `names` is
     * undefined. The mount skips exactly these names; a load must not
     * narrow by them, since `not in` under a case-insensitive collation
     * would also drop a case variant (`SALARY` for `salary`) the mount
     * keeps.
     */
    excluded?: string[],
};

/**
 * A load of a key-value resolver: correlated on the parent key of its
 * scope, it reads the rows of one selection.
 */
export type KeyValueLoad = KeyLoad & {
    selection: KeyValueSelection,
};

/**
 * A key-value source with the owners whose records its rows hang off.
 */
export type KeyValueOwnedMount = {
    mount: KeyValueMount,
    owners: unknown[],
};
