/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { SortDirection } from '@rapiq/core';
import { SortsBaseAdapter } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
import { assertNoMapKey } from './metadata';
import type { RelationsAdapter } from './relations';

/**
 * Keeps `resolveFieldName` the identity: TypeORM maps `alias.property`
 * to its column itself, and a column name passed instead no longer
 * resolves. Only the filters adapter (raw WHERE SQL) maps names.
 */
export class SortsAdapter extends SortsBaseAdapter {
    protected queryBuilder : SelectQueryBuilder<any>;

    constructor(queryBuilder: SelectQueryBuilder<any>, relations: RelationsAdapter) {
        super(relations);

        this.queryBuilder = queryBuilder;
    }

    rootAlias(): string | undefined {
        return this.queryBuilder.alias;
    }

    /**
     * A key below a map column is refused (`sorts:map-key`): there is no
     * column to order by.
     */
    override add(input: string, value: `${SortDirection}`) {
        assertNoMapKey(this.queryBuilder, input, 'sorts');

        super.add(input, value);
    }

    escapeField(field: string) {
        // order-by keys must stay `alias.property` — TypeORM resolves
        // them against its alias map and escapes on its own; pre-escaped
        // names break entity hydration as soon as a join is present.
        return field;
    }

    override execute() {
        // a query without sorts leaves a caller-owned ORDER BY untouched —
        // the same preservation contract the filters adapter applies to
        // WHERE. TypeORM's orderBy({}) would REPLACE the builder state.
        if (Object.keys(this.value).length > 0) {
            this.queryBuilder.orderBy(this.value);
        }
    }
}

/**
 * @deprecated use {@link SortsAdapter}. Removed in 3.0.
 */
export const SortAdapter = SortsAdapter;

// eslint-disable-next-line @tada5hi/type-declaration-location -- Preserve the merged public value and type.
export type SortAdapter = SortsAdapter;
