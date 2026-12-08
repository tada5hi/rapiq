/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ICondition,
    KeyLoad,
    KeyMount,
    KeyProjection,
    ObjectLiteral,
} from '@rapiq/core';


/**
 * A filter operand in the form a key-value row stores it.
 */
export type KeyValueOperand = {
    /**
     * The stored value compared with the filter column (`filterColumn`,
     * by default the value column).
     */
    value: unknown,
    /**
     * A further condition on the row for this operand (e.g.
     * `eq('value_type', 'boolean')`), its fields columns of the rows.
     */
    condition?: ICondition,
    /**
     * `false` compares this operand without a case fold, e.g. a hash
     * that is case-insensitive by construction (a case-insensitive
     * column collation still compares case-insensitively). Otherwise the comparison folds
     * the case when the filter operand was a string and the schema does
     * not compare the key case-sensitively (`filters.caseSensitive`):
     * `fold` never turns folding on.
     */
    fold?: boolean,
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
     * The column a filter compares an operand with. Default: the value
     * column. Loads, and the null check of a filter, keep reading the
     * value column: point it at a column derived from the value (a hash
     * an index can serve) and let `encode` return the operand in that
     * form.
     */
    filterColumn?: string,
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
     * Turn a filter operand into the stored form it is compared in, or
     * into several (a value stored in two encodings): a row matching any
     * of them matches the operand. `undefined` or an empty list refuses
     * it (`keyValueInvalid`, a client error). Default: a string as it
     * is, a finite number, a bigint or a boolean as its string form,
     * anything else refused.
     */
    encode?: (operand: unknown, name: string) => KeyValueOperand | KeyValueOperand[] | undefined,
};

/**
 * A key-value source with its defaults applied.
 */
export type KeyValueSource<ROW extends ObjectLiteral = ObjectLiteral> = {
    mount: KeyMount,
    keyColumn: string,
    valueColumn: string,
    filterColumn: string,
    condition: ICondition | undefined,
    decode: (row: ROW) => unknown,
    encode: (operand: unknown, name: string) => KeyValueOperand | KeyValueOperand[] | undefined,
};

/**
 * A load of a key-value resolver: correlated on the reference of its
 * records, it reads the rows of one projection.
 */
export type KeyValueLoad = KeyLoad & {
    projection: KeyProjection,
};

/**
 * A filter operand in its stored form, and whether its comparison folds
 * the case (see {@link KeyValueOperand.fold}).
 */
export type KeyValueLeafOperand = KeyValueOperand & {
    fold: boolean,
};

/**
 * A filter leaf on a served key as an existence check over the rows of
 * one stored name (`planKeyValueLeaf()`): `exists(operands)` is "the
 * record has a row of `stored` whose value matches an operand" (with the
 * operand's own row condition), or without operands "... whose value is
 * not null". The leaf holds when that check holds, or with `negated`
 * when it does not; `includesNull` adds the presence check of a set
 * membership naming `null` (see `renderKeyValueLeaf()`).
 */
export type KeyValueLeaf = {
    stored: string,
    operands: KeyValueLeafOperand[] | undefined,
    negated: boolean,
    includesNull: boolean,
};

/**
 * How a backend expresses the parts of a key-value leaf: an existence
 * check over the rows of the leaf's stored name, and the conjunction and
 * disjunction of two of them.
 */
export type KeyValueLeafRender<T> = {
    exists(operands: KeyValueLeafOperand[] | undefined, negated: boolean): T,
    and(left: T, right: T): T,
    or(left: T, right: T): T,
};

/**
 * The keys a set of mounts serves (`createServedKeys()`).
 */
export type ServedKeys = {
    /**
     * Whether a mount serves `key`: a flat name, or `<prefix>.<key>`.
     */
    has(key: string): boolean,
    /**
     * Whether a prefix mount serves `name` as its prefix.
     */
    hasPrefix(name: string): boolean,
};
