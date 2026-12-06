/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    KeyLoad,
    KeyLoadAppendedKey,
    KeyLoadMounter,
    KeyLoadPlan,
    KeyLoadSelectedKey,
    KeyResolverRegistry,
} from '@rapiq/adapter-kit';
import { assertKeyLoad, collectLoadKeys } from '@rapiq/adapter-kit';
import { AdapterError, FieldOperator, resolveKey } from '@rapiq/core';
import type { IKeyResolver, KeyClaim, ScopedKey } from '@rapiq/core';
import { parseField } from '../../helpers';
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

    // -----------------------------------------------------------

    protected constructor(
        relations: RELATIONS,
    ) {
        this.relations = relations;
        this.value = [];
        this.keyClaims = [];
    }

    // -----------------------------------------------------------

    clear() {
        this.value = [];
        this.keyClaims = [];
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
    scopeOf(input: string) : string {
        if (this.keyResolverRegistry) {
            return this.keyResolverRegistry.resolve(input).key.scope;
        }

        return resolveKey([], input, {
            context: undefined,
            isRelationPath: (path) => this.relations.isRelationPath(path),
        }).key.scope;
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
     * Ask each key resolver for the loads of the record read whose
     * selection is `columns`, by the rules every adapter shares:
     *
     * - A scope (the root, or an included relation) is read without a
     *   fieldset unless the fieldset narrows it: the root by any picked
     *   column or claimed key, a relation by a picked column of its alias
     *   or a claimed key of it. A resolver loads every name it serves as
     *   a closed set in a scope read without a fieldset.
     * - A claimed key of a relation (`user.locale`) loads for that
     *   relation even without an include; a relation joined only for a
     *   filter loads nothing.
     * - A claimed include (a relation path a resolver claims) reads the
     *   whole name without narrowing the root.
     *
     * Records carry a reference under its bare column names, so the
     * reference columns of a scope, and every column a load of it
     * requires, is appended to `columns` (mutating it) when the fieldset
     * narrows the scope and lacks it; the appended keys are listed per
     * scope, to be stripped after the loads. A relation's columns are
     * appended before the root's, so they narrow the root like any
     * column pick of the relation. Every scope whose selection reads an
     * appended key on its own (read without a fieldset, or picking its
     * column) is listed as selecting it: a record it reaches keeps the
     * key, though another scope appended it. A scope narrowed to claimed
     * keys whose loads select no column of it selects its primary key
     * (`primaryKeyOf()`), appended likewise. A load reading rows without
     * a reference is refused (`featureUnsupported('key-load:reference')`),
     * as is one referencing or requiring a dotted path the backend does
     * not select and strip (`key-load:reference`, `key-load:requires`;
     * see `selectsLoadPath()`).
     *
     * @experimental
     */
    planKeyLoads<
        LOAD extends KeyLoad = KeyLoad,
        RESOLVER extends KeyLoadMounter<LOAD> & IKeyResolver<any, any, any, any> = KeyLoadMounter<LOAD> & IKeyResolver,
    >(
        columns: string[],
        context?: unknown,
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

        for (const { key } of keyClaims) {
            if (key.excluded) {
                continue;
            }

            if (key.scope.length > 0) {
                included.add(key.scope);
            } else {
                rootIncluded = true;
            }
        }

        const isNarrowed = (scope: string) => {
            if (scope.length === 0) {
                return rootIncluded || included.size > 0 || columns.length > 0;
            }

            const prefix = `${this.escapeField(this.relations.buildAlias(scope))}.`;

            return included.has(scope) || columns.some((column) => column.startsWith(prefix));
        };

        const scopes : string[] = [];

        if (!isNarrowed('')) {
            scopes.push('');
        }

        for (const path of this.relations.getIncludedPaths()) {
            if (!isNarrowed(path) && this.readsRelationWhole()) {
                scopes.push(path);
            }
        }

        const items : KeyLoadPlan<LOAD, RESOLVER>['items'] = [];

        for (const resolver of this.keyResolverRegistry.resolvers as readonly RESOLVER[]) {
            const keys : ScopedKey[] = keyClaims
                .filter((keyClaim) => keyClaim.resolver === resolver)
                .map((keyClaim) => keyClaim.key);

            const loads = resolver.planLoads({ keys, scopes }, context ?? this.keyResolverRegistry.context()) as LOAD[];

            for (const load of loads) {
                assertKeyLoad(load, this.readsRows(load), (key) => this.selectsLoadPath(load.scope, key));

                items.push({ resolver, load });
            }
        }

        // a scope selects a key on its own when it is read without a
        // fieldset or picks the key's column, judged before the appends.
        // The column is built without buildField(), which would register
        // the relation as projected and change how it is hydrated.
        const picked = [...columns];
        const selects = (scope: string, key: string) => {
            if (scopes.includes(scope)) {
                return true;
            }

            const alias = scope.length > 0 ? this.relations.buildAlias(scope) : this.rootAlias();
            const column = alias ?
                `${this.escapeField(alias)}.${this.escapeField(key)}` :
                this.escapeField(key);

            return picked.includes(column);
        };

        const appended : KeyLoadAppendedKey[] = [];
        const append = (scope: string, key: string, column: string) => {
            if (columns.includes(column)) {
                return;
            }

            columns.push(column);
            appended.push({ scope, key });
        };

        for (const { load } of items) {
            if (load.scope.length > 0 && included.has(load.scope)) {
                for (const key of this.collectLoadColumns(load)) {
                    append(load.scope, key, this.buildField(`${load.scope}.${key}`, { projected: true }));
                }
            }
        }

        // a claimed root key included, or columns picked: the root
        // selection is narrowed and must carry the load columns.
        if (rootIncluded || columns.length > 0) {
            for (const { load } of items) {
                if (load.scope.length === 0) {
                    for (const key of this.collectLoadColumns(load)) {
                        append('', key, this.buildField(key));
                    }
                }
            }
        }

        // whether `columns` holds a column of the scope's own alias; a
        // root without an alias owns every column of no relation alias.
        const selectsColumnOf = (scope: string) => {
            const alias = scope.length > 0 ? this.relations.buildAlias(scope) : this.rootAlias();

            if (alias) {
                const prefix = `${this.escapeField(alias)}.`;

                return columns.some((column) => column.startsWith(prefix));
            }

            const prefixes = this.relations.getPaths()
                .map((path) => `${this.escapeField(this.relations.buildAlias(path))}.`);

            return columns.some((column) => prefixes.every((prefix) => !column.startsWith(prefix)));
        };

        // a scope the fieldset narrows to claimed keys whose loads select
        // no column of it selects its primary key: a relation without a
        // column is never joined, a root without one reads every column,
        // or none of its own next to the columns of a relation.
        for (const scope of included) {
            if (!selectsColumnOf(scope)) {
                for (const key of this.primaryKeyOf(scope)) {
                    append(scope, key, this.buildField(`${scope}.${key}`, { projected: true }));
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
            for (const scope of ['', ...this.relations.getPaths()]) {
                const appends = appended.some((item) => item.scope === scope && item.key === key);

                if (!appends && selects(scope, key)) {
                    selected.push({ scope, key });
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
     * The primary key columns of the records of `scope` (`''` for the
     * root), selected for a scope the fieldset narrows to claimed keys
     * whose loads select no column of it, and dropped after the loads.
     * Plain SQL knows no primary key: such a scope is refused
     * (`featureUnsupported('key-load:primary-key')`), so a load reading
     * nothing there names a column in `requires`. A backend knowing its
     * columns answers them.
     */
    protected primaryKeyOf(scope: string) : string[] {
        throw AdapterError.featureUnsupported(
            'key-load:primary-key',
            `The fieldset narrows the scope "${scope}" to keys whose loads select no column of it, ` +
            'and plain SQL knows no primary key to select: let a load of it require a column.',
        );
    }

    /**
     * Whether a load of `scope` may reference or require the dotted path
     * `key`: the backend selects it as a column of the records of the
     * scope and strips it again after the loads. Plain SQL knows a
     * dotted field as a column of a relation only, which a load must not
     * join, so it accepts none; a backend knowing embedded columns
     * accepts those.
     */
    protected selectsLoadPath(_scope: string, _key: string) : boolean {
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

    /**
     * The columns of the records of its scope a load reads: its
     * reference columns and the columns it requires. A narrowed selection gains those
     * it lacks, dropped again after the loads.
     */
    protected collectLoadColumns(load: KeyLoad) : string[] {
        return collectLoadKeys(load);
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
        const { key, resolver } = this.keyResolverRegistry ?
            this.keyResolverRegistry.resolve(input) :
            { key: undefined, resolver: undefined };

        // a claimed key is no column: its resolver loads it. A claimed
        // operand of a field condition is refused before the walk
        // (`assertKeyUsage()`).
        if (key && resolver) {
            this.keyClaims.push({
                resolver,
                key: {
                    ...key,
                    ...(operator === FieldOperator.EXCLUDE ? { excluded: true } : {}),
                    ...(options.nameSuffixCondition ? { nameSuffixCondition: options.nameSuffixCondition } : {}),
                },
            });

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

    buildField(input: string, options: { projected?: boolean, operand?: boolean } = {}) {
        const rootAlias = this.rootAlias();

        const output = parseField(
            input,
            rootAlias,
            (path) => this.relations.buildAlias(path),
            (path) => this.relations.isRelationPath(path),
        );

        if (output.relation) {
            this.relations.add(output.relation, { projected: options.projected, operand: options.operand });
        }

        if (output.prefix) {
            return `${this.escapeField(output.prefix)}.${this.escapeField(output.name)}`;
        }

        return this.escapeField(output.name);
    }
}
