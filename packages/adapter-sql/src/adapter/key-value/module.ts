/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueSelection } from '@rapiq/adapter-kit';
import { defineKeyValueSource } from '@rapiq/adapter-kit';
import type { ObjectLiteral } from '@rapiq/core';
import { escapeTableName } from '../../helpers';
import type { SqlKeyContext } from '../keys';
import { BaseKeyTableResolver } from './base';
import type { KeyTableLoad, KeyTableResolverOptions } from './types';

/**
 * A key resolver of `@rapiq/adapter-sql` over a table of `(name, value)`
 * rows (see {@link keyTableResolver}).
 */
export class KeyTableResolver<
    ROW extends ObjectLiteral = ObjectLiteral,
> extends BaseKeyTableResolver<SqlKeyContext, KeyTableLoad, ROW> {
    readonly table: string;

    readonly reference: string;

    constructor(options: KeyTableResolverOptions<ROW>) {
        super(defineKeyValueSource(options), options.foreignKey);

        this.table = options.table;
        this.reference = options.reference || 'id';
    }

    protected tableName(context: SqlKeyContext) : string {
        return escapeTableName(this.table, context.escapeField);
    }

    protected referenceOf() : string {
        return this.reference;
    }

    /**
     * The statement of a selection:
     * `select * from <table> where <fk> in (...) [and <row restriction>]`,
     * placeholders numbered from 1. The row restriction is rendered once
     * right away, so a resolver `condition` the dialect cannot express
     * (`regex` on sqlite, say) is refused by `execute()` rather than by a
     * later `build`.
     */
    protected buildLoad(selection: KeyValueSelection, context: SqlKeyContext) : KeyTableLoad {
        this.whereRows(this.createRowFilters(context.createFilters(), undefined, context), selection);

        return {
            reference: this.reference,
            names: selection.names,
            selection,
            build: (referenceIds) => {
                const name = this.tableName(context);

                if (referenceIds.length === 0) {
                    return { sql: `select * from ${name} where 1 = 0`, params: [] };
                }

                const rows = this.createRowFilters(context.createFilters(), undefined, context);

                rows.whereRaw(
                    `${rows.buildField(this.foreignKey)} in (${rows.buildParamsPlaceholders(referenceIds).join(', ')})`,
                    ...referenceIds,
                );

                this.whereRows(rows, selection);

                const [where, params] = rows.getQueryAndParameters();

                return { sql: `select * from ${name} where ${where}`, params };
            },
        };
    }
}

/**
 * Serve keys from a table of `(name, value)` rows: the flat names `keys`
 * (`locale`, a requested name without a row mounts `null`) or every key
 * below the wildcard `prefix` (`attributes` for `'attributes.*'`, mounted
 * as a map), on the records of the schema the resolver is registered
 * under (`defineKeyResolvers()`), wherever a query reaches them. A filter
 * on a served key renders as a correlated `exists`
 * (`eq`, `ne`, `in`, `nin` and null checks), a selected one is read
 * through `SqlFragments.loads`.
 */
export function keyTableResolver<ROW extends ObjectLiteral = ObjectLiteral>(
    options: KeyTableResolverOptions<ROW>,
) : KeyTableResolver<ROW> {
    return new KeyTableResolver(options);
}
