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

    readonly paths: string[];

    constructor(options: KeyTableResolverOptions<ROW>) {
        super(defineKeyValueSource(options), options.foreignKey);

        this.table = options.table;
        this.reference = options.reference || 'id';
        this.paths = [...(options.paths ?? [''])];
    }

    serves(scope: string) : boolean {
        return this.paths.includes(scope);
    }

    /**
     * The relation paths serving the rows: two resolvers serving one
     * name on one path overlap.
     */
    protected ownersOf() : unknown[] {
        return this.paths;
    }

    protected tableName(context: SqlKeyContext) : string {
        return escapeTableName(this.table, context.escapeField);
    }

    protected referenceOf() : string {
        return this.reference;
    }

    /**
     * One statement per selection:
     * `select * from <table> where <fk> in (...) [and <row restriction>]`,
     * placeholders numbered from 1. The row restriction is rendered once
     * right away, so a resolver `condition` the dialect cannot express
     * (`regex` on sqlite, say) is refused by `execute()` rather than by a
     * later `build`.
     */
    protected buildLoads(selections: KeyValueSelection[], context: SqlKeyContext) : KeyTableLoad[] {
        for (const selection of selections) {
            this.whereRows(this.createScope(context.createFilters(), undefined, context), selection);
        }

        return selections.map((selection) => ({
            scope: selection.scope,
            reference: this.reference,
            names: selection.names,
            selection,
            build: (referenceIds) => {
                const name = this.tableName(context);

                if (referenceIds.length === 0) {
                    return { sql: `select * from ${name} where 1 = 0`, params: [] };
                }

                const scope = this.createScope(context.createFilters(), undefined, context);

                scope.whereRaw(
                    `${scope.buildField(this.foreignKey)} in (${scope.buildParamsPlaceholders(referenceIds).join(', ')})`,
                    ...referenceIds,
                );

                this.whereRows(scope, selection);

                const [where, params] = scope.getQueryAndParameters();

                return { sql: `select * from ${name} where ${where}`, params };
            },
        }));
    }
}

/**
 * Serve keys from a table of `(name, value)` rows: the flat names `keys`
 * (`locale`, a requested name without a row mounts `null`) or every key
 * below the wildcard `prefix` (`attributes` for `'attributes.*'`, mounted
 * as a map), on the records of the relation paths `paths` (default: the
 * root). A filter on a served key renders as a correlated `exists`
 * (`eq`, `ne`, `in`, `nin` and null checks), a selected one is read
 * through `SqlFragments.loads`.
 */
export function keyTableResolver<ROW extends ObjectLiteral = ObjectLiteral>(
    options: KeyTableResolverOptions<ROW>,
) : KeyTableResolver<ROW> {
    return new KeyTableResolver(options);
}
