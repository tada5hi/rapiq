/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoadAppendedKey, KeyLoadPlan, KeyLoadSelectedKey } from '@rapiq/adapter-kit';
import { collectLoadKeys } from '@rapiq/adapter-kit';
import type { PathKey } from '@rapiq/core';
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

/**
 * Keeps `resolveFieldName` the identity: TypeORM maps `alias.property`
 * to its column itself, and a column name passed instead no longer
 * resolves. Only the filters adapter (raw WHERE SQL) maps names.
 */
export class FieldsAdapter extends FieldsBaseAdapter<RelationsAdapter> {
    protected queryBuilder : SelectQueryBuilder<any>;

    /**
     * The key loads of the last execute().
     *
     * @internal
     */
    protected keyLoads : KeyLoadPlan<TypeormKeyLoad, TypeormKeyResolver>['items'];

    /**
     * Load keys (references, required columns, primary keys) execute()
     * added to the select only for the key loads,
     * each with the path whose entities carry it.
     *
     * @internal
     */
    protected keyAppendedKeys : KeyLoadAppendedKey[];

    /**
     * The paths selecting an appended load key on their own, those
     * hydrating it as a baseline key included.
     *
     * @internal
     */
    protected keySelectedKeys : KeyLoadSelectedKey[];

    /**
     * Load key columns this adapter added to the select with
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
     * load keys of the key loads.
     *
     * @internal
     */
    protected selectedColumns : string[];

    /**
     * The `select: false` required columns the last execute() added to
     * a level read whole, to be removed after the post-fetch pass.
     *
     * @internal
     */
    protected requiredAddedKeys : PathKey[];

    /**
     * The select entries this adapter added for a required column, kept
     * across executions like `keyAddedSelects`: a builder read again
     * still holds the entry, which must not then pass for the caller's.
     *
     * @internal
     */
    protected requiredAddedSelects : Map<string, SelectEntry>;

    constructor(queryBuilder: SelectQueryBuilder<any>, relations: RelationsAdapter) {
        super(relations);

        this.queryBuilder = queryBuilder;
        this.keyLoads = [];
        this.keyAppendedKeys = [];
        this.keySelectedKeys = [];
        this.keyAddedSelects = new Map<string, SelectEntry>();
        this.selectedColumns = [];
        this.requiredAddedKeys = [];
        this.requiredAddedSelects = new Map<string, SelectEntry>();
    }

    override clear() {
        super.clear();

        this.selectedColumns = [];
        this.requiredAddedKeys = [];
        this.keyLoads = [];
        this.keyAppendedKeys = [];
        this.keySelectedKeys = [];
    }

    /**
     * The key loads of the last execute(), the load keys added to the
     * select only for them and the paths selecting such a key on their
     * own.
     *
     * @internal
     */
    getKeyLoadPlan() : KeyLoadPlan<TypeormKeyLoad, TypeormKeyResolver> {
        return {
            items: [...this.keyLoads],
            appended: this.keyAppendedKeys.map((item) => ({ ...item })),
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

        this.narrowRootForRelationPicks(columns);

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
     * Pick the key loads. Entities carry a reference under its column
     * name, but TypeORM hydrates no column a sparse select omits (a
     * primary column becomes a virtual select only): when claimed keys
     * are requested and the select lacks a load column, or would be
     * empty and so select every column, `<alias>.<column>` is
     * appended (mutating `columns`) and recorded for `hydrate`.
     *
     * A joined relation loads the keys its resolvers serve when it is
     * included (every closed name, or the named ones of a narrowed
     * fieldset), never when it is joined only for a filter or every
     * relation is hydrated key-only. A narrowed relation hydrates its
     * primary key anyway (#847), so only a load column beyond it is
     * stripped again; the relation counts as selecting its primary key.
     * A relation selected whole by its join leaves a `select: false`
     * load column out: completeKeyLoadPlan() selects it after the joins.
     *
     * @internal
     */
    protected prepareKeyLoads(columns: string[]) {
        this.keyLoads = [];
        this.keyAppendedKeys = [];
        this.keySelectedKeys = [];

        const plan = this.planKeyLoads<TypeormKeyLoad, TypeormKeyResolver>(columns);

        this.keyLoads = plan.items;
        this.keySelectedKeys = [...plan.selected || []];

        // nothing picked and nothing appended: the builder keeps the
        // caller's select below.
        if (columns.length === 0) {
            this.keepCallerSelectLoadKeys();
        } else {
            for (const item of plan.appended) {
                if (item.path.length > 0 && this.isBaselineKey(item.path, item.key)) {
                    this.keySelectedKeys.push(item);

                    continue;
                }

                this.keyAppendedKeys.push(item);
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
    getOperandKeys() : PathKey[] {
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

        // the paths a key resolver mounts a requested key onto
        const claimed = this.keyClaims
            .filter(({ key }) => !key.excluded)
            .map((claim) => claim.path);

        // a relation stays when something besides an operand hydrates it
        // or a relation below it, or a key resolver mounts a key there.
        const kept = (path: string) => paths.some(
            (item) => within(item, path) &&
                relations.hydratesByJoin(item) &&
                !operandPaths.has(item),
        ) || columns.some((column) => !column.operand && within(column.path, path)) ||
            claimed.some((item) => within(item, path));

        const stripped = paths.filter((path) => !kept(path) && (
            operandPaths.has(path) ||
            columns.some((column) => column.operand && within(column.path, path))
        ));

        const output : PathKey[] = [];
        const push = (path: string) => {
            const index = path.lastIndexOf('.');

            output.push({
                path: index === -1 ? '' : path.substring(0, index),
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
     * are joined: a relation selected whole by its join whose reference
     * column, or a column a load of it requires, is `select: false`,
     * which the join's alias-wide selection leaves out, gets it added
     * and recorded, unless the select holds it
     * already (an `onJoin` hook selecting it, say), which keeps it. Then
     * every path selecting an appended key on its own is listed.
     *
     * @internal
     */
    completeKeyLoadPlan() {
        for (const { load, path } of this.keyLoads) {
            for (const key of collectLoadKeys(load)) {
                const column = this.buildHiddenRelationLoadKey(path, key);

                if (column) {
                    this.selectLoadKey(path, key, column);
                }
            }
        }

        this.listSelectingPaths();
    }

    /**
     * Select the required columns (`fields.required` of the schema
     * `schemaOf` answers for a relation path, `''` the root) of a level
     * read whole that the alias-wide selection leaves out: a
     * `select: false` column. A narrowed level lists its required
     * columns as fields (the parser appends them), which selects them by
     * name. The root is read whole when the query selects no column of it
     * and the builder selects it alias-wide, a relation when its join
     * selects it whole. A column the select holds already stays the
     * caller's, unless this adapter added that very entry, now or on an
     * earlier execute() of the builder (for a required column or a key
     * load). The added ones are listed for removal after the post-fetch
     * pass (`getRequiredKeys()`): a whole read returns what the entity's
     * whole selection returns. A key load needing the same column leaves
     * it to that strip: the loads do not remove it, so a check between
     * the fetch and the strip still reads it.
     *
     * @internal
     */
    selectRequiredColumns(schemaOf: (path: string) => { fields: { required: string[] } } | undefined) {
        this.requiredAddedKeys = [];

        {
            const { selects } = this.queryBuilder.expressionMap;

            for (const [column, entry] of this.requiredAddedSelects) {
                if (!selects.includes(entry)) {
                    this.requiredAddedSelects.delete(column);
                }
            }
        }

        const whole = this.relations.fullySelectedRelationAliases();
        const { alias } = this.queryBuilder;
        const rootWhole = this.selectedColumns.length === 0 &&
            this.queryBuilder.expressionMap.selects.some((select) => select.selection === alias);

        for (const path of ['', ...this.relations.getPaths()]) {
            const pathAlias = path.length > 0 ? this.relations.buildAlias(path) : alias;

            if (path.length > 0 ? !whole.has(pathAlias) : !rootWhole) {
                continue;
            }

            for (const name of schemaOf(path)?.fields.required ?? []) {
                const column = `${pathAlias}.${name}`;

                if (!this.isHiddenColumn(path, name)) {
                    continue;
                }

                // read live: addSelect may replace the array.
                const entry = this.queryBuilder.expressionMap.selects.find((select) => select.selection === column);

                if (!entry) {
                    this.queryBuilder.addSelect(column);

                    const { selects } = this.queryBuilder.expressionMap;

                    this.requiredAddedSelects.set(column, selects[selects.length - 1]!);
                    this.requiredAddedKeys.push({ path, name });

                    continue;
                }

                const ours = this.requiredAddedSelects.get(column) === entry ||
                    this.keyAddedSelects.get(column) === entry;

                if (!ours) {
                    continue;
                }

                // a load appending it would strip it while hydrating.
                this.keyAppendedKeys = this.keyAppendedKeys.filter((item) => item.path !== path || item.key !== name);
                this.requiredAddedKeys.push({ path, name });
            }
        }
    }

    /**
     * The `select: false` required columns the last execute() added to a
     * level read whole (see `selectRequiredColumns()`).
     *
     * @internal
     */
    getRequiredKeys() : PathKey[] {
        return this.requiredAddedKeys.map((item) => ({ ...item }));
    }

    /**
     * Forget a load key column added by an earlier execute() whose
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
     * Make sure the select holds `column`, a load key of `path`:
     * a column the select holds is kept, recorded for stripping only
     * when an earlier execute added the very entry; a missing one is
     * added and recorded.
     *
     * @internal
     */
    protected selectLoadKey(path: string, key: string, column: string) {
        const recorded = this.keyAppendedKeys.some((item) => item.path === path && item.key === key);

        if (recorded) {
            return;
        }

        // read live: addSelect may replace the array.
        const entry = this.queryBuilder.expressionMap.selects.find((select) => select.selection === column);

        if (entry) {
            if (this.keyAddedSelects.get(column) === entry) {
                this.keyAppendedKeys.push({ path, key });
            }

            return;
        }

        this.queryBuilder.addSelect(column);

        const { selects } = this.queryBuilder.expressionMap;

        this.keyAddedSelects.set(column, selects[selects.length - 1]!);
        this.keyAppendedKeys.push({ path, key });
    }

    /**
     * A relation hydrated key-only (`hydrationMode: 'key'`) is no
     * relation read whole: it loads only the keys the fieldset names,
     * never every name its resolvers serve.
     */
    protected override rootKeyForRelationPicks() : string[] {
        return this.primaryKeyOf('');
    }

    protected override readsRelationWhole() : boolean {
        return !this.relations.hydratesKeysOnly();
    }

    /**
     * The primary columns of the entity the relation path `path`
     * reaches, the root's for `''`: a path the fieldset narrows to
     * claimed keys whose loads select no column of it selects them.
     */
    protected override primaryKeyOf(path: string) : string[] {
        const { mainAlias } = this.queryBuilder.expressionMap;
        const metadata = mainAlias && mainAlias.hasMetadata ?
            findRelationPathMetadata(mainAlias.metadata, path) :
            undefined;

        if (!metadata || metadata.primaryColumns.length === 0) {
            return super.primaryKeyOf(path);
        }

        return metadata.primaryColumns.map((column) => column.propertyPath);
    }

    /**
     * A load may reference or require a column of an embedded of the
     * entity at `path` (`identity.id`): the select names it by its
     * property path and the strip removes it, with the embedded it
     * empties. A column of a relation is no column of the entity there.
     */
    protected override selectsLoadPath(path: string, key: string) : boolean {
        const { mainAlias } = this.queryBuilder.expressionMap;
        const metadata = mainAlias && mainAlias.hasMetadata ?
            findRelationPathMetadata(mainAlias.metadata, path) :
            undefined;
        const column = metadata ? metadata.findColumnWithPropertyPathStrict(key) : undefined;

        return !!column && !!column.embeddedMetadata;
    }

    /**
     * Whether the relation at `path` selects `property` on its own: a
     * primary column of a relation hydrated by its key.
     *
     * @internal
     */
    protected isBaselineKey(path: string, property: string) : boolean {
        if (!this.relations.selectsPrimaryKey(path)) {
            return false;
        }

        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            return false;
        }

        const metadata = findRelationPathMetadata(mainAlias.metadata, path);

        return !!metadata && metadata.primaryColumns.some((column) => column.propertyPath === property);
    }

    /**
     * No select from the query: the builder keeps the caller's select,
     * which is every column unless the caller narrowed it. A narrowed
     * select lacking the reference of a root load, or a column it
     * requires, gets it added and recorded; so does an alias-wide select
     * of the root when such a column is `select: false`, which
     * alias-wide selection skips. A load column an earlier execute added
     * stays recorded. The load columns of the relations wait for their
     * joins (see completeKeyLoadPlan()).
     *
     * @internal
     */
    protected keepCallerSelectLoadKeys() {
        const { alias } = this.queryBuilder;
        const { selects } = this.queryBuilder.expressionMap;

        // no select at all reads every column.
        if (selects.length === 0) {
            return;
        }

        const selectsAll = selects.some((select) => select.selection === alias);

        for (const { load, path } of this.keyLoads) {
            if (path.length > 0) {
                continue;
            }

            for (const key of collectLoadKeys(load)) {
                if (!selectsAll || this.isHiddenColumn('', key)) {
                    this.selectLoadKey('', key, this.buildField(key));
                }
            }
        }
    }

    /**
     * `<alias>.<key>` of a relation selected whole by its join whose
     * load column `key` is `select: false`, which the join's
     * alias-wide selection leaves out; undefined otherwise. Built
     * without buildField(), which would register the relation as
     * projected and change how it is hydrated.
     *
     * @internal
     */
    protected buildHiddenRelationLoadKey(path: string, key: string) : string | undefined {
        if (path.length === 0) {
            return undefined;
        }

        const alias = this.relations.buildAlias(path);

        if (!this.relations.fullySelectedRelationAliases().has(alias) || !this.isHiddenColumn(path, key)) {
            return undefined;
        }

        return `${alias}.${key}`;
    }

    /**
     * Complete `selected` for the appended load keys: a path
     * appending a key does not select it on its own, and every other
     * path reading it on its own keeps it on a record it shares.
     *
     * @internal
     */
    protected listSelectingPaths() {
        const appends = (path: string, key: string) => this.keyAppendedKeys.some((item) => item.path === path && item.key === key);

        this.keySelectedKeys = this.keySelectedKeys.filter((item) => !appends(item.path, item.key));

        for (const key of new Set(this.keyAppendedKeys.map((item) => item.key))) {
            for (const path of ['', ...this.relations.getPaths()]) {
                const listed = this.keySelectedKeys.some((item) => item.path === path && item.key === key);

                if (!listed && !appends(path, key) && this.selectsOwnKey(path, key)) {
                    this.keySelectedKeys.push({ path, key });
                }
            }
        }
    }

    /**
     * Whether the selection of `path` reads `property` on its own: a
     * column the select holds (the query's, else the caller's, with what
     * the joins and their hooks added), a primary key a relation
     * hydrates by, or a visible column of a path selected whole.
     *
     * @internal
     */
    protected selectsOwnKey(path: string, property: string) : boolean {
        const alias = path.length > 0 ? this.relations.buildAlias(path) : this.queryBuilder.alias;
        const selection = this.queryBuilder.expressionMap.selects.map((select) => select.selection);

        if (selection.includes(`${alias}.${property}`)) {
            return true;
        }

        if (path.length > 0 && this.isBaselineKey(path, property)) {
            return true;
        }

        const selectsAll = path.length > 0 ?
            this.relations.fullySelectedRelationAliases().has(alias) :
            selection.includes(alias);

        return selectsAll && this.hasVisibleColumn(path, property);
    }

    /**
     * Whether a property of the entity at `path` is a `select: false`
     * column, which an alias-wide selection leaves out.
     *
     * @internal
     */
    protected isHiddenColumn(path: string, property: string) : boolean {
        const column = this.findColumn(path, property);

        return !!column && !column.isSelect;
    }

    /**
     * Whether a property of the entity at `path` is a column an
     * alias-wide selection reads.
     *
     * @internal
     */
    protected hasVisibleColumn(path: string, property: string) : boolean {
        const column = this.findColumn(path, property);

        return !!column && column.isSelect;
    }

    /**
     * The column of a property of the entity at `path` (`''` for the
     * root).
     *
     * @internal
     */
    protected findColumn(path: string, property: string) : ColumnMetadata | undefined {
        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            return undefined;
        }

        const metadata = findRelationPathMetadata(mainAlias.metadata, path);

        return metadata ? metadata.findColumnWithPropertyPath(property) : undefined;
    }
}
