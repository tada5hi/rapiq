/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueSelection } from '@rapiq/core';
import type { KeyValueAppendedKey } from '@rapiq/adapter-sql';
import { FieldsBaseAdapter } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
import type { TypeormKeyValueSource } from './key-value';
import { findRelationPathMetadata } from './key-value/owner';
import type { RelationsAdapter } from './relations';

export class FieldsAdapter extends FieldsBaseAdapter<RelationsAdapter> {
    protected queryBuilder : SelectQueryBuilder<any>;

    /**
     * The key-value table loads of the last execute().
     *
     * @internal
     */
    protected keyValueSelections : KeyValueSelection<TypeormKeyValueSource>[];

    /**
     * Parent keys execute() added to the select only for the key-value
     * loads, each with the scope whose entities carry it.
     *
     * @internal
     */
    protected keyValueParentKeys : KeyValueAppendedKey[];

    /**
     * Parent key columns this adapter added to the caller's select with
     * `addSelect`, kept across executions on the same builder: a later
     * execute finds them selected and still owns (and strips) them.
     *
     * @internal
     */
    protected keyValueAddedSelects : Set<string>;

    constructor(queryBuilder: SelectQueryBuilder<any>, relations: RelationsAdapter) {
        super(relations);

        this.queryBuilder = queryBuilder;
        this.keyValueSelections = [];
        this.keyValueParentKeys = [];
        this.keyValueAddedSelects = new Set<string>();
    }

    override clear() {
        super.clear();

        this.keyValueSelections = [];
        this.keyValueParentKeys = [];
    }

    getKeyValueSelections() : KeyValueSelection<TypeormKeyValueSource>[] {
        return [...this.keyValueSelections];
    }

    getKeyValueParentKeys() : KeyValueAppendedKey[] {
        return this.keyValueParentKeys.map((item) => ({ ...item }));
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

        if (columns.length === 0) {
            return;
        }

        this.queryBuilder.select(columns);

        // the select is replaced: nothing added earlier is left.
        this.keyValueAddedSelects.clear();
    }

    /**
     * Pick the key-value loads. Entities carry the parent id under the
     * parent key, but TypeORM hydrates no column a sparse select omits
     * (a primary column becomes a virtual select only): when served
     * names are requested and the select lacks the parent key, or would
     * be empty and so select every column, `<alias>.<parentKey>` is
     * appended (mutating `columns`) and recorded for `hydrate`.
     *
     * A joined relation loads the served names of its owner's tables
     * when it is included (all of them, or the named ones of a narrowed
     * fieldset), never when it is joined only for a filter or every
     * relation is hydrated key-only. A narrowed relation hydrates its
     * primary key anyway (#847), so only a parent key beyond it is
     * stripped again.
     *
     * @internal
     */
    protected prepareKeyValueLoads(columns: string[]) {
        this.keyValueSelections = [];
        this.keyValueParentKeys = [];

        const plan = this.planKeyValueSelections<TypeormKeyValueSource>(columns);
        const { items } = plan;

        this.keyValueSelections = items.map((item) => item.selection);

        // nothing picked and nothing appended: the builder keeps the
        // caller's select below.
        if (!plan.includes && columns.length === 0) {
            this.keepCallerSelectParentKeys();

            return;
        }

        for (const item of items) {
            if (!item.appended) {
                continue;
            }

            const { scope } = item.selection;

            if (scope.length > 0 && this.isBaselineKey(scope, item.parentKey)) {
                continue;
            }

            this.keyValueParentKeys.push({ scope, key: item.parentKey });
        }
    }

    /**
     * A relation hydrated key-only loads no served name, so it needs no
     * parent key either.
     */
    protected override loadsKeyValueRelations() : boolean {
        return !this.relations.hydratesKeysOnly();
    }

    /**
     * Whether the relation at `scope` selects `property` on its own: a
     * primary column of a relation hydrated by its key.
     *
     * @internal
     */
    protected isBaselineKey(scope: string, property: string) : boolean {
        if (!this.relations.selectsPrimaryKey(scope)) {
            return false;
        }

        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            return false;
        }

        const metadata = findRelationPathMetadata(mainAlias.metadata, scope);

        return !!metadata && metadata.primaryColumns.some((column) => column.propertyPath === property);
    }

    /**
     * No select from the query: the builder keeps the caller's select,
     * which is every column unless the caller narrowed it. A narrowed
     * select lacking the parent key gets it added and recorded; so does
     * an alias-wide select when the parent column is `select: false`,
     * which alias-wide selection skips. A parent column an earlier
     * execute added stays recorded.
     *
     * @internal
     */
    protected keepCallerSelectParentKeys() {
        const { alias } = this.queryBuilder;
        const { selects } = this.queryBuilder.expressionMap;

        if (selects.length === 0) {
            return;
        }

        const selectsAll = selects.some((select) => select.selection === alias);

        for (const selection of this.keyValueSelections) {
            // a joined relation reaching here is selected whole by its
            // join, parent key included.
            if (selection.scope.length > 0) {
                continue;
            }

            const parentKey = selection.source.parentKey || 'id';
            const column = this.buildField(parentKey);

            const recorded = this.keyValueParentKeys.some((item) => item.scope === '' && item.key === parentKey);

            if (recorded) {
                continue;
            }

            // read live: addSelect may replace the array.
            const selected = this.queryBuilder.expressionMap.selects.some((select) => select.selection === column);

            if (selected) {
                if (this.keyValueAddedSelects.has(column)) {
                    this.keyValueParentKeys.push({ scope: '', key: parentKey });
                }

                continue;
            }

            if (selectsAll && !this.isHiddenRootColumn(parentKey)) {
                continue;
            }

            this.queryBuilder.addSelect(column);
            this.keyValueAddedSelects.add(column);
            this.keyValueParentKeys.push({ scope: '', key: parentKey });
        }
    }

    /**
     * Whether a root property is a `select: false` column, which an
     * alias-wide selection leaves out.
     *
     * @internal
     */
    protected isHiddenRootColumn(property: string) : boolean {
        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            return false;
        }

        const column = mainAlias.metadata.findColumnWithPropertyPath(property);

        return !!column && !column.isSelect;
    }
}
