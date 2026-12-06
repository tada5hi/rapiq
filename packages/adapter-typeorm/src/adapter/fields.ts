/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    KeyLoadAppendedKey,
    KeyLoadPlan,
    KeyLoadSelectedKey,
} from '@rapiq/adapter-kit';
import type { ScopedKey } from '@rapiq/core';
import { FieldOperator } from '@rapiq/core';
import { FieldsBaseAdapter } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata.js';
import type { TypeormKeyLoad, TypeormKeyResolver } from './keys';
import { assertNoMapKey, findRelationPathMetadata } from './metadata';
import type { RelationsAdapter } from './relations';

/**
 * An entry of the select list of a query builder.
 */
type SelectEntry = SelectQueryBuilder<any>['expressionMap']['selects'][number];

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
     * Parent key columns this adapter added to the select with
     * `addSelect`, each with the entry it added, kept across executions
     * on the same builder: a later execute finds the entry selected and
     * still owns (and strips) the column. An entry the caller replaced,
     * by the same column even, is the caller's.
     *
     * @internal
     */
    protected keyAddedSelects : Map<string, SelectEntry>;

    /**
     * The columns the last execute() selected explicitly, before the
     * parent keys of the key loads.
     *
     * @internal
     */
    protected selectedColumns : string[];

    constructor(queryBuilder: SelectQueryBuilder<any>, relations: RelationsAdapter) {
        super(relations);

        this.queryBuilder = queryBuilder;
        this.keyLoads = [];
        this.keyParentKeys = [];
        this.keySelectedKeys = [];
        this.keyAddedSelects = new Map<string, SelectEntry>();
        this.selectedColumns = [];
    }

    override clear() {
        super.clear();

        this.selectedColumns = [];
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
    override buildField(input: string, options: { projected?: boolean, operand?: boolean } = {}) {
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

        this.selectedColumns = [...columns];

        // an entry added by an earlier execute that the caller replaced
        // or dropped since is no longer the adapter's.
        this.reconcileKeyAddedSelects();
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
     * parent key out: completeKeyLoadPlan() selects it after the joins.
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
        }
    }

    /**
     * The keys of the entities the last execute() selected only as
     * field condition operands (rapiq#830), to be removed after the
     * post-fetch pass: a column no field selects, or a relation that is
     * neither included, nor picked from, nor hydrated by its join for
     * anything but an operand, nor holding a key a resolver mounts (then
     * the relation itself). A primary key the relation's key baseline
     * selects anyway stays. Read once the relations are joined.
     *
     * @internal
     */
    getOperandKeys() : ScopedKey[] {
        const { relations } = this;
        const operandPaths = new Set(relations.getOperandPaths());
        const paths = relations.getPaths();

        const pathByAlias = new Map<string, string>(
            paths.map((path) => [relations.buildAlias(path), path]),
        );

        pathByAlias.set(this.queryBuilder.alias, '');

        const isOperand = (column: string) => {
            const entries = this.value.filter(
                (entry) => entry.name === column && entry.operator !== FieldOperator.EXCLUDE,
            );

            return entries.length > 0 && entries.every((entry) => entry.operand);
        };

        const columns : {
            path: string, 
            property: string, 
            operand: boolean 
        }[] = [];

        for (const column of this.selectedColumns) {
            const index = column.indexOf('.');
            const path = index === -1 ? undefined : pathByAlias.get(column.substring(0, index));

            if (typeof path !== 'undefined') {
                columns.push({
                    path,
                    property: column.substring(index + 1),
                    operand: isOperand(column),
                });
            }
        }

        const within = (path: string, parent: string) => path === parent ||
            path.startsWith(`${parent}.`);

        // the scopes a key resolver mounts a requested key onto
        const claimed = this.keyClaims
            .filter(({ key }) => !key.excluded)
            .map(({ key }) => key.scope);

        // a relation stays when something besides an operand hydrates it
        // or a relation below it, or a key resolver mounts a key there.
        const kept = (path: string) => paths.some(
            (item) => within(item, path) &&
                relations.hydratesByJoin(item) &&
                !operandPaths.has(item),
        ) || columns.some((column) => !column.operand && within(column.path, path)) ||
            claimed.some((scope) => within(scope, path));

        const stripped = paths.filter((path) => !kept(path) && (
            operandPaths.has(path) ||
            columns.some((column) => column.operand && within(column.path, path))
        ));

        const output : ScopedKey[] = [];
        const push = (path: string) => {
            const index = path.lastIndexOf('.');

            output.push({
                scope: index === -1 ? '' : path.substring(0, index),
                name: path.substring(index + 1),
            });
        };

        for (const path of stripped) {
            const index = path.lastIndexOf('.');

            if (index === -1 || !stripped.includes(path.substring(0, index))) {
                push(path);
            }
        }

        const root = this.queryBuilder.expressionMap.mainAlias!.metadata;

        // a primary key the key baseline of its relation selects anyway
        const isBaselineKey = (path: string, property: string) => {
            if (path.length === 0 || !relations.selectsPrimaryKey(path)) {
                return false;
            }

            const metadata = findRelationPathMetadata(root, path);

            return !!metadata && metadata.primaryColumns.some((item) => item.propertyPath === property);
        };

        // the outermost embedded (`profile` of `profile.firstName`) whose
        // every selected column is an operand goes whole: removing its
        // columns alone would leave an empty object behind.
        const embeddedOf = (column: { path: string, property: string }) => {
            const segments = column.property.split('.');

            for (let i = 1; i < segments.length; i++) {
                const prefix = segments.slice(0, i).join('.');
                const operandOnly = columns
                    .filter((item) => item.path === column.path && (
                        item.property === prefix ||
                        item.property.startsWith(`${prefix}.`)
                    ))
                    .every((item) => item.operand);

                if (operandOnly) {
                    return prefix;
                }
            }

            return column.property;
        };

        const pushed = new Set<string>();

        for (const column of columns) {
            const removed = stripped.some((path) => within(column.path, path));

            if (!column.operand || removed || isBaselineKey(column.path, column.property)) {
                continue;
            }

            const property = embeddedOf(column);
            const path = column.path.length > 0 ? `${column.path}.${property}` : property;

            if (!pushed.has(path)) {
                pushed.add(path);
                push(path);
            }
        }

        return output;
    }

    /**
     * Complete the key loads of the last execute() once the relations
     * are joined: a relation selected whole by its join whose parent
     * column, or a column a load of it requires, is `select: false`,
     * which the join's alias-wide selection leaves out, gets it added
     * and recorded, unless the select holds it
     * already (an `onJoin` hook selecting it, say), which keeps it. Then
     * every scope selecting an appended key on its own is listed.
     *
     * @internal
     */
    completeKeyLoadPlan() {
        for (const { load } of this.keyLoads) {
            for (const key of this.collectLoadColumns(load)) {
                const column = this.buildHiddenRelationParentKey(load.scope, key);

                if (column) {
                    this.selectParentKey(load.scope, key, column);
                }
            }
        }

        this.listSelectingScopes();
    }

    /**
     * Forget a parent key column added by an earlier execute() whose
     * entry is gone from the select: the caller replaced the select (by
     * the same column even) or dropped the column.
     *
     * @internal
     */
    protected reconcileKeyAddedSelects() {
        const { selects } = this.queryBuilder.expressionMap;

        for (const [column, entry] of this.keyAddedSelects) {
            if (!selects.includes(entry)) {
                this.keyAddedSelects.delete(column);
            }
        }
    }

    /**
     * Make sure the select holds `column`, the parent key of `scope`:
     * a column the select holds is kept, recorded for stripping only
     * when an earlier execute added the very entry; a missing one is
     * added and recorded.
     *
     * @internal
     */
    protected selectParentKey(scope: string, parentKey: string, column: string) {
        const recorded = this.keyParentKeys.some((item) => item.scope === scope && item.key === parentKey);

        if (recorded) {
            return;
        }

        // read live: addSelect may replace the array.
        const entry = this.queryBuilder.expressionMap.selects.find((select) => select.selection === column);

        if (entry) {
            if (this.keyAddedSelects.get(column) === entry) {
                this.keyParentKeys.push({ scope, key: parentKey });
            }

            return;
        }

        this.queryBuilder.addSelect(column);

        const { selects } = this.queryBuilder.expressionMap;

        this.keyAddedSelects.set(column, selects[selects.length - 1]!);
        this.keyParentKeys.push({ scope, key: parentKey });
    }

    /**
     * A relation hydrated key-only (`hydrationMode: 'key'`) is no
     * relation read whole: it loads only the keys the fieldset names,
     * never every name its resolvers serve.
     */
    protected override readsRelationWhole() : boolean {
        return !this.relations.hydratesKeysOnly();
    }

    /**
     * The primary columns of the entity the relation path `scope`
     * reaches, the root's for `''`: a scope the fieldset narrows to
     * claimed keys whose loads select no column of it selects them.
     */
    protected override primaryKeyOf(scope: string) : string[] {
        const { mainAlias } = this.queryBuilder.expressionMap;
        const metadata = mainAlias && mainAlias.hasMetadata ?
            findRelationPathMetadata(mainAlias.metadata, scope) :
            undefined;

        if (!metadata || metadata.primaryColumns.length === 0) {
            return super.primaryKeyOf(scope);
        }

        return metadata.primaryColumns.map((column) => column.propertyPath);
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
     * select lacking the root's parent key, or a column a root load
     * requires, gets it added and recorded; so does an alias-wide select
     * of the root when such a column is `select: false`, which
     * alias-wide selection skips. A parent column
     * an earlier execute added stays recorded. The parent keys of the
     * relations wait for their joins (see completeKeyLoadPlan()).
     *
     * @internal
     */
    protected keepCallerSelectParentKeys() {
        const { alias } = this.queryBuilder;
        const { selects } = this.queryBuilder.expressionMap;

        // no select at all reads every column.
        if (selects.length === 0) {
            return;
        }

        const selectsAll = selects.some((select) => select.selection === alias);

        for (const { load } of this.keyLoads) {
            if (load.scope.length > 0) {
                continue;
            }

            for (const key of this.collectLoadColumns(load)) {
                if (!selectsAll || this.isHiddenColumn('', key)) {
                    this.selectParentKey('', key, this.buildField(key));
                }
            }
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
    protected listSelectingScopes() {
        const appends = (scope: string, key: string) => this.keyParentKeys.some((item) => item.scope === scope && item.key === key);

        this.keySelectedKeys = this.keySelectedKeys.filter((item) => !appends(item.scope, item.key));

        for (const key of new Set(this.keyParentKeys.map((item) => item.key))) {
            for (const scope of ['', ...this.relations.getPaths()]) {
                const listed = this.keySelectedKeys.some((item) => item.scope === scope && item.key === key);

                if (!listed && !appends(scope, key) && this.selectsOwnKey(scope, key)) {
                    this.keySelectedKeys.push({ scope, key });
                }
            }
        }
    }

    /**
     * Whether the selection of `scope` reads `property` on its own: a
     * column the select holds (the query's, else the caller's, with what
     * the joins and their hooks added), a primary key a relation
     * hydrates by, or a visible column of a scope selected whole.
     *
     * @internal
     */
    protected selectsOwnKey(scope: string, property: string) : boolean {
        const alias = scope.length > 0 ? this.relations.buildAlias(scope) : this.queryBuilder.alias;
        const selection = this.queryBuilder.expressionMap.selects.map((select) => select.selection);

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
