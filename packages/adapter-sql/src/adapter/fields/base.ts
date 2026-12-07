/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    KeyLoadAppendedKey,
    KeyLoadMounter,
    KeyLoadPlan,
    KeyLoadSelectedKey,
    KeyResolverRegistry,
} from '@rapiq/adapter-kit';
import { assertKeyLoad, collectLoadKeys } from '@rapiq/adapter-kit';
import type { IKeyResolver, KeyClaim, KeyLoad } from '@rapiq/core';
import { AdapterError, FieldOperator, resolveKey } from '@rapiq/core';
import type { ColumnBuildContext } from '../column';
import { buildColumn, resolveColumn } from '../column';
import type { RelationsBaseAdapter } from '../relations';
import type { FieldAddOptions, IFieldsAdapter } from './types';

export abstract class FieldsBaseAdapter<
    RELATIONS extends RelationsBaseAdapter = RelationsBaseAdapter,
> implements IFieldsAdapter {
    protected relations: RELATIONS;

    /**
     * selection fields.
     *
     * e.g. ['name', 'project.id']
     */
    protected value : {
        name: string, 
        operator?: `${FieldOperator}`, 
        operand?: boolean 
    }[];

    /**
     * Requested keys a key resolver claims, kept with their operator and
     * name suffix condition; they never reach the selection columns.
     */
    protected keyClaims : KeyClaim[];

    protected keyResolverRegistry : KeyResolverRegistry<any, any> | undefined;

    /**
     * The escaped property name each aliased selection column (a column
     * `resolveFieldName` maps) is aliased to.
     *
     * @internal
     */
    protected columnAliases : Map<string, string>;

    // -----------------------------------------------------------

    protected constructor(
        relations: RELATIONS,
    ) {
        this.relations = relations;
        this.value = [];
        this.keyClaims = [];
        this.columnAliases = new Map();
    }

    // -----------------------------------------------------------

    clear() {
        this.value = [];
        this.keyClaims = [];
        this.columnAliases = new Map();
    }

    // -----------------------------------------------------------

    /**
     * Share the key resolvers of the root adapter.
     *
     * @experimental
     */
    setKeyResolverRegistry(keyResolverRegistry: KeyResolverRegistry<any, any> | undefined) {
        this.keyResolverRegistry = keyResolverRegistry;
    }

    /**
     * The relation path of the records `input` is read from: the reading
     * a key resolver claims, else the longest relation path of the key.
     *
     * @internal
     */
    pathOf(input: string) : string {
        if (this.keyResolverRegistry) {
            return this.keyResolverRegistry.resolve(input).path;
        }

        return resolveKey(input, {
            resolvers: {},
            context: () => undefined,
            schemaOf: () => undefined,
            isRelationPath: (path) => this.relations.isRelationPath(path),
        }).path;
    }

    /**
     * The requested keys a key resolver claims.
     *
     * @internal
     */
    getKeyClaims() : KeyClaim[] {
        return this.keyClaims.map((keyClaim) => ({ ...keyClaim, key: { ...keyClaim.key } }));
    }

    /**
     * Ask the key resolvers for the loads of the record read whose
     * selection is `columns`, at every relation path the schema they
     * serve appears at, by the rules every adapter shares:
     *
     * - The records at a path (the root, or an included relation) are
     *   read without a fieldset unless the fieldset narrows them: the
     *   root by any picked column or claimed key, a relation by a picked
     *   column of its alias or a claimed key of it. A resolver loads
     *   every name it serves as a closed set at a path read without a
     *   fieldset.
     * - A claimed key of a relation (`user.locale`) loads for that
     *   relation even without an include; a relation joined only for a
     *   filter loads nothing.
     * - A claimed include (a relation path a resolver claims) reads the
     *   whole name without narrowing the root.
     *
     * Records carry a reference under its bare column names, so the
     * reference columns of a path, and every column a load of it
     * requires, is appended to `columns` (mutating it) when the fieldset
     * narrows the path and lacks it; the appended keys are listed per
     * path, to be stripped after the loads. A relation's columns are
     * appended before the root's, so they narrow the root like any
     * column pick of the relation. Every path whose selection reads an
     * appended key on its own (read without a fieldset, or picking its
     * column) is listed as selecting it: a record it reaches keeps the
     * key, though another path appended it. A path narrowed to claimed
     * keys whose loads select no column of it selects its primary key
     * (`primaryKeyOf()`), appended likewise. A load reading rows without
     * a reference is refused (`featureUnsupported('key-load:reference')`),
     * as is one referencing or requiring a dotted path or a name with an
     * escaped dot the backend does not select and strip
     * (`key-load:reference`, `key-load:requires`; see `selectsLoadPath()`).
     *
     * @experimental
     */
    planKeyLoads<
        LOAD extends KeyLoad = KeyLoad,
        RESOLVER extends KeyLoadMounter<LOAD> & IKeyResolver<any, any, any, any> = KeyLoadMounter<LOAD> & IKeyResolver,
    >(
        columns: string[],
    ) : KeyLoadPlan<LOAD, RESOLVER> {
        if (!this.keyResolverRegistry) {
            return {
                items: [],
                appended: [],
                selected: [],
            };
        }

        const keyClaims = this.getKeyClaims();

        const included = new Set<string>();
        let rootIncluded = false;

        for (const { key, path } of keyClaims) {
            if (key.excluded) {
                continue;
            }

            if (path.length > 0) {
                included.add(path);
            } else {
                rootIncluded = true;
            }
        }

        const isNarrowed = (path: string) => {
            if (path.length === 0) {
                return rootIncluded || included.size > 0 || columns.length > 0;
            }

            // a relation a field names itself is read whole (#1075).
            if (this.readsWhole(path)) {
                return false;
            }

            const prefix = `${this.escapeField(this.relations.buildAlias(path))}.`;

            return included.has(path) || columns.some((column) => column.startsWith(prefix));
        };

        const whole : string[] = [];

        if (!isNarrowed('')) {
            whole.push('');
        }

        for (const path of this.relations.getIncludedPaths()) {
            if (!isNarrowed(path) && this.readsRelationWhole()) {
                whole.push(path);
            }
        }

        const registry = this.keyResolverRegistry as unknown as KeyResolverRegistry<unknown, RESOLVER>;
        const items : KeyLoadPlan<LOAD, RESOLVER>['items'] = registry.planLoads<LOAD>(
            keyClaims as KeyClaim<RESOLVER>[],
            whole,
            (load, path) => assertKeyLoad(load, this.readsRows(load), path, (key) => this.selectsLoadPath(path, key)),
        );

        // a level read without a fieldset reads the caller's own columns,
        // under their physical names: a load reading a column the name
        // maps would read nothing there.
        for (const { load, path } of items) {
            if (!whole.includes(path)) {
                continue;
            }

            for (const key of collectLoadKeys(load)) {
                if (this.resolveFieldName(key, path.length > 0 ? path : undefined) !== key) {
                    throw AdapterError.featureUnsupported(
                        'key-load:mapped-column',
                        `The records at "${path}" are read without a fieldset, so their columns keep the names ` +
                        `of the database, and a load reads "${key}", a name mapped to another column: ` +
                        'pick the columns of the records with a fieldset.',
                    );
                }
            }
        }

        // a path selects a key on its own when it is read without a
        // fieldset or picks the key's column, judged before the appends.
        // The column is rendered as buildField() renders a pick, but
        // registers no relation: buildField() would register it as
        // projected and change how it is hydrated.
        const picked = [...columns];
        const selects = (path: string, key: string) => {
            if (whole.includes(path)) {
                return true;
            }

            const column = buildColumn(path.length > 0 ? `${path}.${key}` : key, this.columnContext(), {
                register: false,
                alias: true,
            });

            return picked.includes(column);
        };

        const appended : KeyLoadAppendedKey[] = [];
        const append = (path: string, key: string, column: string) => {
            if (columns.includes(column)) {
                return;
            }

            columns.push(column);
            appended.push({ path, key });
        };

        // a relation read whole (a field naming it, #1075) selects every
        // column a load reads already.
        for (const { load, path } of items) {
            if (path.length > 0 && included.has(path) && !this.readsWhole(path)) {
                for (const key of collectLoadKeys(load)) {
                    append(path, key, this.buildField(`${path}.${key}`, { projected: true }));
                }
            }
        }

        // a claimed root key included, or columns picked: the root
        // selection is narrowed and must carry the load columns.
        if (rootIncluded || columns.length > 0) {
            for (const { load, path } of items) {
                if (path.length === 0) {
                    for (const key of collectLoadKeys(load)) {
                        append('', key, this.buildField(key));
                    }
                }
            }
        }

        // whether `columns` holds a column of the path's own alias; a
        // root without an alias owns every column of no relation alias.
        const selectsColumnOf = (path: string) => {
            const alias = path.length > 0 ? this.relations.buildAlias(path) : this.rootAlias();

            if (alias) {
                const prefix = `${this.escapeField(alias)}.`;

                return columns.some((column) => column.startsWith(prefix));
            }

            const prefixes = this.relations.getPaths()
                .map((path) => `${this.escapeField(this.relations.buildAlias(path))}.`);

            return columns.some((column) => prefixes.every((prefix) => !column.startsWith(prefix)));
        };

        // a path the fieldset narrows to claimed keys whose loads select
        // no column of it selects its primary key: a relation without a
        // column is never joined, a root without one reads every column,
        // or none of its own next to the columns of a relation.
        for (const path of included) {
            if (!this.readsWhole(path) && !selectsColumnOf(path)) {
                for (const key of this.primaryKeyOf(path)) {
                    append(path, key, this.buildField(`${path}.${key}`, { projected: true }));
                }
            }
        }

        if (rootIncluded && !selectsColumnOf('')) {
            for (const key of this.primaryKeyOf('')) {
                append('', key, this.buildField(key));
            }
        }

        const selected : KeyLoadSelectedKey[] = [];

        for (const key of new Set(appended.map((item) => item.key))) {
            for (const path of ['', ...this.relations.getPaths()]) {
                const appends = appended.some((item) => item.path === path && item.key === key);

                if (!appends && selects(path, key)) {
                    selected.push({ path, key });
                }
            }
        }

        return {
            items,
            appended,
            selected,
        };
    }

    /**
     * Whether an included relation the fieldset does not narrow is read
     * whole, so its resolvers load every name they serve there (a
     * closed set). A backend hydrating such a relation by its key alone
     * answers false: the relation then loads only the keys the fieldset
     * names.
     */
    protected readsRelationWhole() : boolean {
        return true;
    }

    /**
     * Whether the relation at `path` is read whole because a field names
     * it itself (#1075), and the backend reads such a relation whole.
     *
     * @internal
     */
    protected readsWhole(path: string) : boolean {
        return this.relations.isWhole(path) && this.readsRelationWhole();
    }

    /**
     * A fieldset naming relations only, whole (`fields: ['realm']`),
     * leaves the root without a column of its own, which reads every
     * column. Narrow the root to the key `rootKeyForRelationPicks()`
     * answers instead, as the fieldset of another adapter narrows it.
     * A fieldset touching a root column (an exclusion too) or a claimed
     * root key keeps its own narrowing.
     *
     * @experimental
     */
    narrowRootForRelationPicks(columns: string[]) : void {
        if (!this.relations.hasWhole()) {
            return;
        }

        const alias = this.rootAlias();
        const prefixes = this.relations.getPaths()
            .map((path) => `${this.escapeField(this.relations.buildAlias(path))}.`);
        const isRootColumn = (column: string) => (alias ?
            column.startsWith(`${this.escapeField(alias)}.`) :
            prefixes.every((prefix) => !column.startsWith(prefix)));

        const touchesRoot = this.value.some((element) => isRootColumn(element.name));
        const claimsRoot = this.getKeyClaims().some((claim) => claim.path.length === 0);

        if (touchesRoot || claimsRoot) {
            return;
        }

        for (const key of this.rootKeyForRelationPicks()) {
            columns.push(this.buildField(key));
        }
    }

    /**
     * The primary key of the root a fieldset naming relations only
     * narrows the root to. Plain SQL knows none, so it refuses the
     * fieldset (`fields:relation-only`); backends with metadata
     * override it.
     *
     * @experimental
     */
    protected rootKeyForRelationPicks() : string[] {
        throw AdapterError.featureUnsupported(
            'fields:relation-only',
            'The fieldset names relations only, which leaves the root without a column of its own, ' +
            'and plain SQL knows no primary key to narrow it to: pick a column of the root.',
        );
    }

    /**
     * The primary key columns of the records at `path` (`''` for the
     * root), selected for a path the fieldset narrows to claimed keys
     * whose loads select no column of it, and dropped after the loads.
     * Plain SQL knows no primary key: such a path is refused
     * (`featureUnsupported('key-load:primary-key')`), so a load reading
     * nothing there names a column in `requires`. A backend knowing its
     * columns answers them.
     */
    protected primaryKeyOf(path: string) : string[] {
        throw AdapterError.featureUnsupported(
            'key-load:primary-key',
            `The fieldset narrows the records at "${path}" to keys whose loads select no column of them, ` +
            'and plain SQL knows no primary key to select: let a load of it require a column.',
        );
    }

    /**
     * Whether a load of the records at `path` may reference or require
     * `key`, a dotted path or a name with an escaped dot: the backend
     * selects it as a column of those records and strips it again after
     * the loads. Plain SQL knows a dotted field as a column of a relation
     * only, which a load must not join, and selects a column by its plain
     * name, so it accepts none; a backend knowing embedded columns
     * accepts those.
     */
    protected selectsLoadPath(_path: string, _key: string) : boolean {
        return false;
    }

    /**
     * Whether a load reads rows (a statement or a fetch), so it needs a
     * reference to read them for.
     *
     * @internal
     */
    protected readsRows(load: KeyLoad) : boolean {
        const { build, fetch } = load as { build?: unknown, fetch?: unknown };

        return typeof build === 'function' || typeof fetch === 'function';
    }

    // -----------------------------------------------------------

    protected abstract rootAlias() : string | undefined;

    protected abstract escapeField(field: string) : string;

    /**
     * Apply the accumulated state to a backend target.
     * Fragment-emitting backends have nothing to apply.
     */
    execute() : void {}

    // -----------------------------------------------------------

    add(input: string, operator?: `${FieldOperator}`, options: FieldAddOptions = {}) {
        const resolved = this.keyResolverRegistry ? this.keyResolverRegistry.resolve(input) : undefined;

        // a claimed key is no column: its resolver loads it. A claimed
        // operand of a field condition is refused before the walk
        // (`assertKeyUsage()`).
        if (resolved && resolved.key) {
            this.keyClaims.push({
                resolver: resolved.resolver,
                key: {
                    ...resolved.key,
                    ...(operator === FieldOperator.EXCLUDE ? { excluded: true } : {}),
                    ...(options.nameSuffixCondition ? { nameSuffixCondition: options.nameSuffixCondition } : {}),
                },
                path: resolved.path,
            });

            return;
        }

        // a field naming a relation itself hydrates the whole relation,
        // as a pick-free include does, whatever else the fieldset picks of
        // it (#1075): no column of its own.
        if (
            operator !== FieldOperator.EXCLUDE &&
            !options.operand &&
            this.relations.isRelationName(input)
        ) {
            // registers the relation it belongs to (below the root),
            // narrowed by it as by a column.
            this.buildField(input, { projected: true });
            this.relations.add(input, { whole: true });

            return;
        }

        const name = this.buildField(input, {
            // Only a genuine client pick narrows an included relation to a
            // sparse selection (#847): excluded fields select nothing, and
            // condition operands (#830) are fetch plumbing, not a projection.
            projected: operator !== FieldOperator.EXCLUDE && !options.operand,
            operand: options.operand,
        });

        this.value.push({
            name,
            operator,
            ...(options.operand ? { operand: true } : {}),
        });
    }

    /**
     * Escaped selection columns (excluded fields are dropped).
     */
    getColumns() : string[] {
        const output : string[] = [];

        for (let i = 0; i < this.value.length; i++) {
            const element = this.value[i] as { name: string, operator?: `${FieldOperator}` };

            if (element.operator === FieldOperator.EXCLUDE) {
                continue;
            }

            output.push(element.name);
        }

        return output;
    }

    /**
     * Resolve a parsed field name to the identifier the database knows.
     * Backends with column metadata override this to map property names
     * to column names (e.g. `realmId` -> `realm_id`); the default is the
     * identity, matching schemaless SQL usage.
     *
     * @param name the property path after the relation path: the last
     *   segment, or a dotted path when its prefix is no relation (an
     *   embedded column such as `profile.firstName`)
     * @param relationPath dotted relation prefix, if any
     */
    resolveFieldName(name: string, _relationPath?: string) : string {
        return name;
    }

    /**
     * What `buildColumn()` reads of this adapter.
     *
     * @internal
     */
    protected columnContext() : ColumnBuildContext {
        return {
            rootAlias: this.rootAlias(),
            relations: this.relations,
            escapeField: (field) => this.escapeField(field),
            resolveFieldName: (name, relationPath) => this.resolveFieldName(name, relationPath),
        };
    }

    /**
     * The escaped selection column of `input`; a column the name maps
     * (`resolveFieldName`) is aliased to its property name.
     */
    buildField(input: string, options: { projected?: boolean, operand?: boolean } = {}) {
        const { column, alias } = resolveColumn(input, this.columnContext(), {
            relation: { projected: options.projected, operand: options.operand },
            alias: true,
        });

        if (alias) {
            this.columnAliases.set(column, alias);
        }

        return column;
    }

    /**
     * The escaped property name the selection column `column` is
     * aliased to, if `resolveFieldName` maps it.
     *
     * @internal
     */
    getColumnAlias(column: string) : string | undefined {
        return this.columnAliases.get(column);
    }
}
