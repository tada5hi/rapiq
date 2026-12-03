/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { FieldOperator } from '@rapiq/core';
import type { KeyValueSelection, KeyValueTables } from '@rapiq/adapter-sql';
import { FieldsBaseAdapter } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
import type { KeyValueTable } from './key-value-table';
import type { RelationsAdapter } from './relations';

export class FieldsAdapter extends FieldsBaseAdapter<RelationsAdapter> {
    protected queryBuilder : SelectQueryBuilder<any>;

    /**
     * The key-value table loads of the last execute().
     */
    protected keyValueSelections : KeyValueSelection<KeyValueTable>[];

    /**
     * Root properties execute() added to the select only for the
     * key-value loads.
     */
    protected keyValueParentKeys : string[];

    constructor(queryBuilder: SelectQueryBuilder<any>, relations: RelationsAdapter) {
        super(relations);

        this.queryBuilder = queryBuilder;
        this.keyValueSelections = [];
        this.keyValueParentKeys = [];
    }

    override clear() {
        super.clear();

        this.keyValueSelections = [];
        this.keyValueParentKeys = [];
    }

    getKeyValueSelections() : KeyValueSelection<KeyValueTable>[] {
        return [...this.keyValueSelections];
    }

    getKeyValueParentKeys() : string[] {
        return [...this.keyValueParentKeys];
    }

    rootAlias(): string | undefined {
        return this.queryBuilder.alias;
    }

    escapeField(field: string) {
        // selection keys must stay `alias.property` — TypeORM resolves
        // them against its alias map and escapes on its own; pre-escaped
        // names break column resolution and entity hydration.
        return field;
    }

    override execute() {
        // A relation join-and-selected as a whole subtree (a pick-free `include`
        // in the default 'full' hydration mode) is hydrated by the join itself,
        // so its columns must not also appear in the explicit select — that
        // duplicates the output alias (MySQL rejects it, #831). A relation
        // joined only for a filter/sort, hydrated id-only ('key' mode), or
        // narrowed to its direct field picks (#847) is NOT auto-selected, so a
        // field that references it stays and is projected sparsely.
        const selected = this.relations.fullySelectedRelationAliases();

        // Duplicates collapse to their first occurrence: a repeated column
        // (e.g. a hand-built IR naming a field twice) would render a duplicate
        // output alias, which MySQL rejects (#831).
        const seen = new Set<string>();

        const columns = this.getColumns().filter((column) => {
            if (seen.has(column)) {
                return false;
            }

            seen.add(column);

            // The join alias is always the FIRST dotted segment: relation aliases
            // never contain '.', and a column behind a relation may carry a dotted
            // embedded path (e.g. `r4_role.profile.firstName`). Splitting on the
            // last dot would miss those and re-project the embedded column (#831).
            const index = column.indexOf('.');

            if (index === -1) {
                return true;
            }

            return !selected.has(column.substring(0, index));
        });

        this.prepareKeyValueLoads(columns);

        if (columns.length > 0) {
            this.queryBuilder.select(columns);
        }
    }

    /**
     * Pick the key-value loads. Entities carry the parent id under the
     * parent key, but TypeORM hydrates no column a sparse select omits
     * (a primary column becomes a virtual select only): when served
     * names are requested and the select lacks the parent key, or would
     * be empty and so select every column, `<alias>.<parentKey>` is
     * appended (mutating `columns`) and recorded for `hydrate`.
     */
    protected prepareKeyValueLoads(columns: string[]) {
        this.keyValueSelections = [];
        this.keyValueParentKeys = [];

        if (!this.keyValueTables) {
            return;
        }

        const tables = this.keyValueTables as KeyValueTables<KeyValueTable>;
        const fields = this.getKeyValueFields();
        const hasIncludes = fields.some((field) => field.operator !== FieldOperator.EXCLUDE);

        // column includes without a served one: nothing served was
        // requested, exactly as an unnamed column is not selected.
        if (columns.length > 0 && !hasIncludes) {
            return;
        }

        this.keyValueSelections = tables.select(fields);

        if (!hasIncludes) {
            this.keepCallerSelectParentKeys();

            return;
        }

        for (const selection of this.keyValueSelections) {
            const parentKey = selection.table.parentKey || 'id';
            const column = this.buildField(parentKey);

            if (!columns.includes(column)) {
                columns.push(column);
                this.keyValueParentKeys.push(parentKey);
            }
        }
    }

    /**
     * No select from the query: the builder keeps the caller's select,
     * which is every column unless the caller narrowed it. A narrowed
     * select lacking the parent key gets it added and recorded.
     */
    protected keepCallerSelectParentKeys() {
        const { alias } = this.queryBuilder;
        const { selects } = this.queryBuilder.expressionMap;

        const selectsAll = selects.some((select) => select.selection === alias);

        if (selects.length === 0 || selectsAll) {
            return;
        }

        for (const selection of this.keyValueSelections) {
            const parentKey = selection.table.parentKey || 'id';
            const column = this.buildField(parentKey);

            // read live: addSelect may replace the array.
            const selected = this.queryBuilder.expressionMap.selects.some((select) => select.selection === column);

            if (selected) {
                continue;
            }

            this.queryBuilder.addSelect(column);
            this.keyValueParentKeys.push(parentKey);
        }
    }
}
