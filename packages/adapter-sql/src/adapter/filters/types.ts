/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DialectOptions, TemporalKind  } from '../../dialect';
import type { KeyValueOperand, KeyValueResolved, KeyValueTable } from '../key-value-table';
import type { ISubAdapter } from '../types';


export interface IFiltersAdapter extends ISubAdapter {
    conditions: string[];

    params : unknown[];

    where(field: string, operator: string, value?: unknown) : this;
    whereRaw(sql: string, ...values: unknown[]) : this;

    buildField(input: string) : string;

    buildParamPlaceholder() : string;
    buildParamsPlaceholders(input: unknown[]) : string[];

    getFieldPrefix(): string;
    setFieldPrefix(prefix: string) : void;

    regexp(field: string, placeholder: string, ignoreCase: boolean) : string;

    isRegexpSupported() : boolean;

    mod(field: string, divisorPlaceholder: string, remainderPlaceholder: string) : string;

    caseFold(input: string) : string;

    /**
     * Optional so an adapter predating the LIKE rendering still
     * satisfies the interface; the visitor falls back to `caseFold`.
     */
    caseFoldLike?(input: string) : string;

    isLikeBracketWildcard?() : boolean;

    castText?(input: string, field?: string) : string;

    isCaseFoldable(field: string) : boolean;

    bindValue(field: string, value: unknown) : unknown;

    /**
     * How a column stores a temporal value, read by the `bucket` group
     * function; `undefined` for a column that is not temporal. Optional
     * so an implementation predating grouped queries keeps compiling.
     */
    temporalKind?(field: string) : TemporalKind | undefined;

    /**
     * Whether a column holds numbers, read by the `sum` aggregate
     * function. Optional so an implementation predating grouped
     * queries keeps compiling.
     */
    isNumeric?(field: string) : boolean;

    /**
     * The key-value table serving an undotted root field, or undefined
     * when the field is an ordinary column (or sits under a prefix).
     * Optional so an implementation predating key-value tables keeps
     * compiling.
     *
     * @experimental
     */
    resolveKeyValue?(field: string) : KeyValueResolved | undefined;

    /**
     * Render a correlated `exists (...)` over the key-value table for
     * one served name, with the operands OR-ed inside (none: the row
     * merely exists). `fold[i]` case-folds the i-th operand. Placeholders are allocated in order and the
     * returned params match them.
     *
     * @experimental
     */
    buildKeyValueExists?(
        resolved: KeyValueResolved,
        operands: KeyValueOperand[] | undefined,
        fold: boolean[],
    ) : [string, unknown[]];

    merge<
        T extends IFiltersAdapter,
    >(
        query: T,
        operator?: 'and' | 'or',
        isInverted? : boolean,
    ) : this;

    child() : this;

    getQueryAndParameters(): [string, unknown[]];
}

export type FiltersContainerOptions = {
    rootAlias?: string,
    /**
     * Tables serving undotted root keys from (name, value) rows.
     */
    keyValueTables?: KeyValueTable[],
} & DialectOptions;
