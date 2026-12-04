/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DialectOptions, TemporalKind  } from '../../dialect';
import type { KeyValueResolved } from '@rapiq/core';
import type { SqlKeyValueSource, SqlKeyValueSourceBase } from '../key-value';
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
    resolveKeyValue?(field: string) : KeyValueResolved<SqlKeyValueSourceBase> | undefined;

    /**
     * The scope of a correlated `exists (...)` over the key-value table
     * serving one name: an adapter whose fields are columns of that
     * table (correlated to this adapter's root row already) and the
     * `from` clause (`<table> <alias>`). The caller renders the
     * table's `condition`, the key equality and the operands into the
     * adapter. Placeholders continue this adapter's numbering.
     *
     * @experimental
     */
    buildKeyValueSubquery?(resolved: KeyValueResolved<SqlKeyValueSourceBase>) : KeyValueSubquery;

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
     * Tables serving keys from (name, value) rows, at the root and on
     * the relation paths their `paths` name.
     */
    keyValueSources?: SqlKeyValueSource<any>[],
} & DialectOptions;

/**
 * The key-value table an adapter renders conditions on: its fields are
 * columns of `table`, qualified by `alias` (bare without one).
 *
 * @experimental
 */
export type KeyValueTableRef = {
    table: SqlKeyValueSourceBase,
    alias?: string,
};

/**
 * @experimental
 */
export type KeyValueSubquery = {
    adapter: IFiltersAdapter,
    /**
     * `<table> <alias>`, escaped.
     */
    from: string,
};
