/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoadAppendedKey, KeyLoadPlan, KeyLoadSelectedKey } from '@rapiq/adapter-kit';
import { FieldsBaseAdapter } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata.js';
import type { TypeormKeyLoad, TypeormKeyResolver } from './keys';
import { assertNoMapKey, findRelationPathMetadata } from './metadata';
import type { RelationsAdapter } from './relations';

export class FieldsAdapter extends FieldsBaseAdapter<RelationsAdapter> {
    protected queryBuilder : SelectQueryBuilder<any>;

    /**
     * The key loads of the last execute().
     *
     * @internal
     */
    protected keyLoads : KeyLoadPlan<TypeormKeyLoad, TypeormKeyResolver>['items'];

    /**
     * Parent keys execute() added to the select only for the key loads,
     * each with the scope whose entities carry it.
     *
     * @internal
     */
    protected keyParentKeys : KeyLoadAppendedKey[];

    /**
     * The scopes selecting an appended parent key on their own, those
     * hydrating it as a baseline key included.
     *
     * @internal
     */
    protected keySelectedKeys : KeyLoadSelectedKey[];

    /**
     * Parent key columns this adapter added to the caller's select with
     * `addSelect`, kept across executions on the same builder: a later
     * execute finds them selected and still owns (and strips) them.
     *
     * @internal
     */
    protected keyAddedSelects : Set<string>;

    constructor(queryBuilder: SelectQueryBuilder<any>, relations: RelationsAdapter) {
        super(relations);

        this.queryBuilder = queryBuilder;
        this.keyLoads = [];
        this.keyParentKeys = [];
        this.keySelectedKeys = [];
        this.keyAddedSelects = new Set<string>();
    }

    override clear() {
        super.clear();

        this.keyLoads = [];
        this.keyParentKeys = [];
        this.keySelectedKeys = [];
    }

    /**
     * The key loads of the last execute(), the parent keys added to the
     * select only for them and the scopes selecting such a key on their
     * own.
     *
     * @internal
     */
    getKeyLoadPlan() : KeyLoadPlan<TypeormKeyLoad, TypeormKeyResolver> {
        return {
            items: [...this.keyLoads],
            appended: this.keyParentKeys.map((item) => ({ ...item })),
            selected: this.keySelectedKeys.map((item) => ({ ...item })),
        };
    }

    rootAlias(): string | undefined {
        return this.queryBuilder.alias;
    }

    /**
     * A key below a map column is refused (`fields:map-key`): TypeORM
     * would select it as a column that does not exist.
     */
    override buildField(input: string, options: { projected?: boolean } = {}) {
        assertNoMapKey(this.queryBuilder, input, 'fields');

        return super.buildField(input, options);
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

        this.prepareKeyLoads(columns);

        if (columns.length === 0) {
            return;
        }

        this.queryBuilder.select(columns);

        // the select is replaced: nothing added earlier is left.
        this.keyAddedSelects.clear();
    }

    /**
     * Pick the key loads. Entities carry the parent id under the parent
     * key, but TypeORM hydrates no column a sparse select omits (a
     * primary column becomes a virtual select only): when claimed keys
     * are requested and the select lacks the parent key, or would be
     * empty and so select every column, `<alias>.<parentKey>` is
     * appended (mutating `columns`) and recorded for `hydrate`.
     *
     * A joined relation loads the keys its resolvers serve when it is
     * included (every closed name, or the named ones of a narrowed
     * fieldset), never when it is joined only for a filter or every
     * relation is hydrated key-only. A narrowed relation hydrates its
     * primary key anyway (#847), so only a parent key beyond it is
     * stripped again; the relation counts as selecting its primary key.
     * A relation selected whole by its join leaves a `select: false`
     * parent key out: it is appended and stripped the same way.
     *
     * @internal
     */
    protected prepareKeyLoads(columns: string[]) {
        this.keyLoads = [];
        this.keyParentKeys = [];
        this.keySelectedKeys = [];

        const plan = this.planKeyLoads<TypeormKeyLoad, TypeormKeyResolver>(columns);

        this.keyLoads = plan.items;
        this.keySelectedKeys = [...plan.selected || []];

        // nothing picked and nothing appended: the builder keeps the
        // caller's select below.
        if (columns.length === 0) {
            this.keepCallerSelectParentKeys();
        } else {
            for (const item of plan.appended) {
                if (item.scope.length > 0 && this.isBaselineKey(item.scope, item.key)) {
                    this.keySelectedKeys.push(item);

                    continue;
                }

                this.keyParentKeys.push(item);
            }

            for (const { load } of this.keyLoads) {
                const column = this.buildHiddenRelationParentKey(load.scope, load.parentKey);

                if (!column || columns.includes(column)) {
                    continue;
                }

                columns.push(column);
                this.keyParentKeys.push({ scope: load.scope, key: load.parentKey });
            }
        }

        this.listSelectingScopes(columns);
    }

    /**
     * A relation hydrated key-only loads no claimed key, so it needs no
     * parent key either.
     */
    protected override loadsRelationKeys() : boolean {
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
     * an alias-wide select, the root's or the one a relation is joined
     * with, when the parent column is `select: false`, which alias-wide
     * selection skips. A parent column an earlier execute added stays
     * recorded.
     *
     * @internal
     */
    protected keepCallerSelectParentKeys() {
        const { alias } = this.queryBuilder;
        const { selects } = this.queryBuilder.expressionMap;

        const selectsAll = selects.some((select) => select.selection === alias);

        for (const { load } of this.keyLoads) {
            const { scope, parentKey } = load;

            let column : string | undefined;

            if (scope.length > 0) {
                // a joined relation reaching here is selected whole by
                // its join, parent key included unless it is hidden.
                column = this.buildHiddenRelationParentKey(scope, parentKey);
            } else if (selects.length > 0) {
                column = this.buildField(parentKey);
            }

            if (!column) {
                continue;
            }

            const recorded = this.keyParentKeys.some((item) => item.scope === scope && item.key === parentKey);

            if (recorded) {
                continue;
            }

            // read live: addSelect may replace the array.
            const selected = this.queryBuilder.expressionMap.selects.some((select) => select.selection === column);

            if (selected) {
                if (this.keyAddedSelects.has(column)) {
                    this.keyParentKeys.push({ scope, key: parentKey });
                }

                continue;
            }

            if (scope.length === 0 && selectsAll && !this.isHiddenColumn('', parentKey)) {
                continue;
            }

            this.queryBuilder.addSelect(column);
            this.keyAddedSelects.add(column);
            this.keyParentKeys.push({ scope, key: parentKey });
        }
    }

    /**
     * `<alias>.<parentKey>` of a relation selected whole by its join
     * whose parent column is `select: false`, which the join's
     * alias-wide selection leaves out; undefined otherwise. Built
     * without buildField(), which would register the relation as
     * projected and change how it is hydrated.
     *
     * @internal
     */
    protected buildHiddenRelationParentKey(scope: string, parentKey: string) : string | undefined {
        if (scope.length === 0) {
            return undefined;
        }

        const alias = this.relations.buildAlias(scope);

        if (!this.relations.fullySelectedRelationAliases().has(alias) || !this.isHiddenColumn(scope, parentKey)) {
            return undefined;
        }

        return `${alias}.${parentKey}`;
    }

    /**
     * Complete `selected` for the appended parent keys: a scope
     * appending a key does not select it on its own, and every other
     * scope reading it on its own keeps it on a record it shares.
     *
     * @internal
     */
    protected listSelectingScopes(columns: string[]) {
        const appends = (scope: string, key: string) => this.keyParentKeys.some((item) => item.scope === scope && item.key === key);

        this.keySelectedKeys = this.keySelectedKeys.filter((item) => !appends(item.scope, item.key));

        for (const key of new Set(this.keyParentKeys.map((item) => item.key))) {
            for (const scope of ['', ...this.relations.getPaths()]) {
                const listed = this.keySelectedKeys.some((item) => item.scope === scope && item.key === key);

                if (!listed && !appends(scope, key) && this.selectsOwnKey(scope, key, columns)) {
                    this.keySelectedKeys.push({ scope, key });
                }
            }
        }
    }

    /**
     * Whether the selection of `scope` reads `property` on its own: a
     * column the query (or, without one, the caller) selects, a primary
     * key a relation hydrates by, or a visible column of a scope
     * selected whole.
     *
     * @internal
     */
    protected selectsOwnKey(scope: string, property: string, columns: string[]) : boolean {
        const alias = scope.length > 0 ? this.relations.buildAlias(scope) : this.queryBuilder.alias;
        // the query's columns replace the caller's select.
        const selection = columns.length > 0 ?
            columns :
            this.queryBuilder.expressionMap.selects.map((select) => select.selection);

        if (selection.includes(`${alias}.${property}`)) {
            return true;
        }

        if (scope.length > 0 && this.isBaselineKey(scope, property)) {
            return true;
        }

        const selectsAll = scope.length > 0 ?
            this.relations.fullySelectedRelationAliases().has(alias) :
            selection.includes(alias);

        return selectsAll && this.hasVisibleColumn(scope, property);
    }

    /**
     * Whether a property of the entity at `scope` is a `select: false`
     * column, which an alias-wide selection leaves out.
     *
     * @internal
     */
    protected isHiddenColumn(scope: string, property: string) : boolean {
        const column = this.findColumn(scope, property);

        return !!column && !column.isSelect;
    }

    /**
     * Whether a property of the entity at `scope` is a column an
     * alias-wide selection reads.
     *
     * @internal
     */
    protected hasVisibleColumn(scope: string, property: string) : boolean {
        const column = this.findColumn(scope, property);

        return !!column && column.isSelect;
    }

    /**
     * The column of a property of the entity at `scope` (`''` for the
     * root).
     *
     * @internal
     */
    protected findColumn(scope: string, property: string) : ColumnMetadata | undefined {
        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            return undefined;
        }

        const metadata = findRelationPathMetadata(mainAlias.metadata, scope);

        return metadata ? metadata.findColumnWithPropertyPath(property) : undefined;
    }
}
