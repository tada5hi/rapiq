/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DialectOptions, TemporalKind  } from '../../dialect';
import type { ResolvedKey } from '@rapiq/core';
import type { SqlKeyContext, SqlKeyResolver } from '../keys';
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
     * How a field reads when a key resolver claims it, or undefined for
     * a column. Optional so an implementation predating
     * key resolvers keeps compiling.
     *
     * @experimental
     */
    resolveKey?(field: string) : ResolvedKey<SqlKeyResolver> | undefined;

    /**
     * The context a key resolver renders a filter leaf of this adapter
     * on the records at `path` in; required with `resolveKey`.
     *
     * @experimental
     */
    keyContext?(path?: string) : SqlKeyContext;

    /**
     * Whether a relation path from the root is a to-many relation: the
     * condition a key resolver answers may not cross one
     * (`featureUnsupported('filters:key-resolver-condition')`). The
     * standalone adapter cannot see cardinality and implements none; a
     * backend reading metadata does.
     *
     * @experimental
     */
    isToManyPath?(path: string) : boolean;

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
} & DialectOptions;

/**
 * The columns of another table an adapter renders conditions on
 * (`FiltersBaseAdapter.createForeignChild`).
 *
 * @experimental
 */
export type ForeignColumns = {
    /**
     * The escaped (and qualified) column a field names.
     */
    build: (name: string) => string,
    /**
     * Backend data about the table (an entity metadata, say), read by
     * the backend's hooks.
     */
    target?: unknown,
};
