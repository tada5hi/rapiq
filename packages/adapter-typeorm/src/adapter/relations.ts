/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { RelationsBaseAdapter, splitFirst } from '@rapiq/adapter-sql';
import type { EntityMetadata, SelectQueryBuilder } from 'typeorm';
import { DriverUtils } from 'typeorm/driver/DriverUtils.js';
import { findRelationPathMetadata } from './metadata';
import type { RelationsAdapterOptions } from './types';

type RelationSelectMode = 'none' | 'full' | 'key';

export class RelationsAdapter extends RelationsBaseAdapter {
    protected queryBuilder : SelectQueryBuilder<any>;

    protected options : RelationsAdapterOptions;

    constructor(
        queryBuilder: SelectQueryBuilder<any>,
        options: RelationsAdapterOptions = {},
    ) {
        super(options);

        this.queryBuilder = queryBuilder;
        this.options = options;
    }

    /**
     * A dotted prefix only counts as a relation when every segment
     * resolves through the relation metadata — embedded column paths
     * (e.g. `profile.firstName` for `@Column(() => Profile)`) are dotted
     * too, but have nothing to join: they render against their parent
     * alias with the embedded column's database name instead.
     */
    override isRelationPath(path: string) : boolean {
        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            return super.isRelationPath(path);
        }

        return !!findRelationPathMetadata(mainAlias.metadata, path);
    }

    /**
     * A field names a relation itself when every segment of its path is
     * a relation of the entity metadata (`fields: ['user']`): it
     * hydrates the whole relation (#1075).
     */
    override isRelationName(path: string) : boolean {
        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata || path.length === 0) {
            return false;
        }

        return !!findRelationPathMetadata(mainAlias.metadata, path);
    }

    /**
     * Whether `execute()` would join a to-many relation (one-to-many or
     * many-to-many) on any registered path, answered from the metadata
     * alone, so a caller can refuse before the builder is touched.
     */
    joinsToMany() : boolean {
        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            return false;
        }

        for (const entry of this.value) {
            let { metadata } = mainAlias;
            let rest : string | undefined = entry.path;

            while (rest) {
                let segment : string;

                [segment, rest] = splitFirst(rest);

                const relation = metadata.findRelationWithPropertyPath(segment);

                if (!relation) {
                    break;
                }

                if (relation.isOneToMany || relation.isManyToMany) {
                    return true;
                }

                metadata = relation.inverseEntityMetadata;
            }
        }

        return false;
    }

    override execute() : void {
        for (const relation of this.value) {
            if (relation.executed) {
                // a `clear: false` continuation: the fields adapter rebuilt
                // the select list, dropping what the join selected (#1086).
                this.reselect(relation.path);

                continue;
            }

            if (this.join(relation.path)) {
                relation.executed = true;
            }
        }
    }

    /**
     * Select again what a relation joined by an earlier execute() hydrates
     * now: the whole relation, its primary key, or nothing. The join stays
     * as it is; only the selection is applied, without repeating a column
     * the select list holds already.
     *
     * @internal
     */
    protected reselect(path: string) : void {
        const mode = this.selectMode(path);
        const { mainAlias } = this.queryBuilder.expressionMap;

        if (mode === 'none' || !mainAlias || !mainAlias.hasMetadata) {
            return;
        }

        const target = findRelationPathMetadata(mainAlias.metadata, path);

        if (target) {
            this.applySelection(this.buildAlias(path), mode, target);
        }
    }

    /**
     * Select a joined relation: the whole relation (`'full'`), replacing
     * every select of one of its columns the whole select covers (a
     * primary key of an earlier `'key'` hydration, a column an `onJoin`
     * hook selected), which would repeat an output alias (#831); a
     * `select: false` column (one a key load added) stays, since the
     * whole select does not cover it, and so does a select with an
     * output alias of its own. Or its primary key (`'key'`).
     *
     * @internal
     */
    protected applySelection(alias: string, mode: 'full' | 'key', target: EntityMetadata) : void {
        const { expressionMap } = this.queryBuilder;

        if (mode === 'full') {
            const selected = expressionMap.selects.some((select) => select.selection === alias);

            if (selected) {
                return;
            }

            const columns = target.columns.filter((column) => column.isSelect);
            const covered = new Set(columns.map((column) => `${alias}.${column.propertyPath}`));
            // the output aliases the whole select emits: a raw projection
            // under one of them (a paging column, rapiq#1038) repeats it.
            const emitted = new Set(columns.map((column) => DriverUtils.buildAlias(
                this.queryBuilder.connection.driver,
                undefined,
                alias,
                column.databaseName,
            )));

            // a select with an output alias of its own (`role_label`) is
            // the caller's, and the whole select does not repeat it.
            expressionMap.selects = expressionMap.selects.filter((select) => (select.aliasName ?
                !emitted.has(select.aliasName) :
                !covered.has(select.selection)));
            this.queryBuilder.addSelect(alias);

            return;
        }

        // Selecting the primary key alone hydrates the relation object
        // id-only (TypeORM's JoinAttribute.isSelected matches any selected
        // `<alias>.<column>`), which strict dialects accept under GROUP BY.
        // Guarded because relations run after fields: a `<relation>.<pk>`
        // field path (or a full `<alias>` select) already covers the key,
        // and re-adding it multiplies duplicate SELECT columns.
        for (const column of target.primaryColumns) {
            const selection = `${alias}.${column.propertyPath}`;
            const selected = expressionMap.selects.some(
                (select) => select.selection === selection || select.selection === alias,
            );

            if (!selected) {
                this.queryBuilder.addSelect(selection);
            }
        }
    }

    /**
     * Aliases of the relations `execute()` will join-*and-select* as a whole
     * subtree — i.e. `selectMode(path) === 'full'`. Such a relation contributes
     * every one of its columns through the join, so a field that also projects
     * into it is redundant, and re-selecting the column duplicates its output
     * alias, which MySQL rejects (#831). The fields adapter drops those columns.
     *
     * Deliberately keyed on `'full'`, not `shouldSelect`: an id-only `'key'`
     * relation is a plain `leftJoin` that does NOT auto-select its columns, so a
     * `<relation>.<column>` field there must stay in the explicit select. The
     * same holds for an included relation narrowed by its direct field picks
     * (#847) — only pick-free `'full'` includes reach this set, which is why the
     * only columns still dropped here are force-projected condition operands (#830),
     * covered by the full join.
     */
    fullySelectedRelationAliases() : Set<string> {
        const output = new Set<string>();

        for (const relation of this.value) {
            if (this.selectMode(relation.path) === 'full') {
                output.add(this.buildAlias(relation.path));
            }
        }

        return output;
    }

    /**
     * Whether every hydrated relation is narrowed to its primary key
     * (`hydrationMode: 'key'`): such a relation is never read whole, so
     * its key resolvers load only the keys the fieldset names.
     *
     * @internal
     */
    hydratesKeysOnly() : boolean {
        return this.options.hydrationMode === 'key';
    }

    /**
     * Whether `execute()` selects the primary key of the relation at
     * `path` on its own: an id-only or a field-narrowed hydration.
     *
     * @internal
     */
    selectsPrimaryKey(path: string) : boolean {
        return this.selectMode(path) === 'key';
    }

    /**
     * Whether the join of the relation at `path` selects columns of its
     * own: a whole subtree or the primary key baseline.
     *
     * @internal
     */
    hydratesByJoin(path: string) : boolean {
        return this.selectMode(path) !== 'none';
    }

    protected join(input: string): boolean {
        let relationFullName : string | undefined = input;
        let path : string | undefined;
        let meta = this.queryBuilder.expressionMap.mainAlias!.metadata;
        let parentAlias = this.queryBuilder.alias;

        const { joinAttributes } = this.queryBuilder.expressionMap;

        while (relationFullName) {
            let relationName : string;

            [relationName, relationFullName] = splitFirst(relationFullName);

            path = path ?
                `${path}.${relationName}` :
                relationName;

            const relation = meta.findRelationWithPropertyPath(relationName);

            if (!relation) {
                return false;
            }

            const alias = this.buildAlias(path);

            const joined = joinAttributes.some(
                (joinAttribute) => joinAttribute.alias.name === alias,
            );

            if (!joined) {
                this.applyJoin(
                    `${parentAlias}.${relationName}`,
                    alias,
                    this.selectMode(path),
                    relation.inverseEntityMetadata,
                );

                if (this.options.onJoin) {
                    this.options.onJoin(path, alias, this.queryBuilder);
                }
            }

            meta = relation.inverseEntityMetadata;
            parentAlias = alias;
        }

        return true;
    }

    /**
     * Whether the joined relation's columns should be selected (hydrated).
     * An explicitly `include`d relation is hydrated; a relation joined purely
     * for a filter/sort (not `include`d) stays a plain `leftJoin`, so its
     * columns are selected only when a field references them.
     */
    protected shouldSelect(path: string): boolean {
        if (this.options.joinAndSelect) {
            return true;
        }

        const entry = this.value.find((join) => join.path === path);

        if (entry && entry.include) {
            return true;
        }

        // a relation below which a field names a relation whole is
        // hydrated as well, by its primary key: TypeORM attaches a joined
        // relation through its selected parent only (#1075).
        return this.value.some((join) => !!join.whole && join.path.startsWith(`${path}.`));
    }

    /**
     * Resolve how a joined relation is materialized: `'none'` (plain join,
     * unselected), `'full'` (whole subtree) or `'key'` (id-only baseline).
     * The `hydrationMode` option narrows every *hydrated* relation to its
     * primary key so it survives `GROUP BY <root>.id` on strict dialects.
     *
     * A hydrated relation with direct field picks is projected sparsely by
     * that fieldset (#847): the fields adapter already selects the requested
     * `<alias>.<column>` references, and the `'key'` baseline adds the primary
     * key when the fieldset misses it — an all-NULL fieldset would otherwise
     * be indistinguishable from a join miss and hydrate the relation as null.
     * Without any direct pick the whole subtree is selected (#824). This is
     * uniform across the hydration triggers: `joinAndSelect` widens WHICH
     * relations hydrate (every joined one), never how much of a
     * fieldset-carrying one is selected.
     */
    protected selectMode(path: string): RelationSelectMode {
        if (!this.shouldSelect(path)) {
            return 'none';
        }

        if (this.options.hydrationMode === 'key') {
            return 'key';
        }

        const entry = this.value.find((join) => join.path === path);

        // a relation a field names itself is read whole, whatever the
        // fieldset picks of it besides (#1075).
        if (entry && entry.projected && !entry.whole) {
            return 'key';
        }

        return 'full';
    }

    protected applyJoin(
        property: string,
        alias: string,
        mode: RelationSelectMode,
        target: EntityMetadata,
    ) : void {
        const inner = this.options.joinType === 'inner';

        if (mode === 'full') {
            if (inner) {
                this.queryBuilder.innerJoinAndSelect(property, alias);
            } else {
                this.queryBuilder.leftJoinAndSelect(property, alias);
            }

            return;
        }

        // 'none' (filter/sort-only) or 'key' (id-only hydration): a plain join.
        if (inner) {
            this.queryBuilder.innerJoin(property, alias);
        } else {
            this.queryBuilder.leftJoin(property, alias);
        }

        if (mode === 'key') {
            this.applySelection(alias, mode, target);
        }
    }
}
