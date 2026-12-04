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
    KeyResolverSet,
} from '@rapiq/adapter-kit';
import { FieldOperator, resolveKey } from '@rapiq/core';
import type { IKeyResolver, KeyRead } from '@rapiq/core';
import { parseField } from '../../helpers';
import type { KeyResolverRead } from '../keys';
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
    protected value : { name: string, operator?: `${FieldOperator}` }[];

    /**
     * Requested keys a key resolver claims, kept with their operator and
     * name suffix condition; they never reach the selection columns.
     */
    protected keyReads : KeyResolverRead[];

    protected keyResolvers : KeyResolverSet<any, any> | undefined;

    // -----------------------------------------------------------

    protected constructor(
        relations: RELATIONS,
    ) {
        this.relations = relations;
        this.value = [];
        this.keyReads = [];
    }

    // -----------------------------------------------------------

    clear() {
        this.value = [];
        this.keyReads = [];
    }

    // -----------------------------------------------------------

    /**
     * Share the key resolvers of the root adapter.
     *
     * @experimental
     */
    setKeyResolvers(keys: KeyResolverSet<any, any> | undefined) {
        this.keyResolvers = keys;
    }

    /**
     * The relation path of the records `input` is read from: the reading
     * a key resolver claims, else the longest relation path of the key.
     *
     * @internal
     */
    scopeOf(input: string) : string {
        if (this.keyResolvers) {
            return this.keyResolvers.resolve(input).key.scope;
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
    getKeyReads() : KeyResolverRead[] {
        return this.keyReads.map((item) => ({ ...item, read: { ...item.read } }));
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
     * Records carry the parent id under the bare parent key, so the
     * parent key column of a scope is appended to `columns` (mutating it)
     * when the fieldset narrows the scope and lacks it; the appended keys
     * are listed per scope, to be stripped after the loads. A relation's
     * parent key is appended before the root's, so it narrows the root
     * like any column pick of the relation. Every scope whose selection
     * reads an appended key on its own (read without a fieldset, or
     * picking its column) is listed as selecting it: a record it reaches
     * keeps the key, though another scope appended it.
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
        if (!this.keyResolvers) {
            return {
                items: [],
                appended: [],
                selected: [],
            };
        }

        const loadsRelations = this.loadsRelationKeys();
        const reads = this.getKeyReads();

        // an include of a claimed name reads it whole unless the
        // fieldset names keys below it.
        const includes = this.relations.getKeyIncludes().filter((include) => reads.every(({ resolver, read }) => !(resolver === include.resolver &&
            !read.exclude &&
            read.scope === include.read.scope &&
            read.name.startsWith(`${include.read.name}.`))));

        const included = new Set<string>();
        let rootIncluded = false;

        for (const { read } of reads) {
            if (read.exclude) {
                continue;
            }

            if (read.scope.length > 0) {
                included.add(read.scope);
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

        if (loadsRelations) {
            for (const path of this.relations.getIncludedPaths()) {
                if (!isNarrowed(path)) {
                    scopes.push(path);
                }
            }
        }

        const items : KeyLoadPlan<LOAD, RESOLVER>['items'] = [];

        for (const resolver of this.keyResolvers.resolvers as readonly RESOLVER[]) {
            // the deferred check of an included key-value relation rides
            // along on its read until relations.keyValue is removed.
            const keys : KeyRead[] = [...reads, ...includes]
                .filter((item) => item.resolver === resolver)
                .map((item) => (item.keyValueGate ? { ...item.read, keyValueGate: item.keyValueGate } : item.read))
                .filter((read) => loadsRelations || read.scope.length === 0);

            const loads = resolver.load({ keys, scopes }, context ?? this.keyResolvers.context()) as LOAD[];

            for (const load of loads) {
                if (load.scope.length > 0 && !loadsRelations) {
                    continue;
                }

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
                append(load.scope, load.parentKey, this.buildField(`${load.scope}.${load.parentKey}`, { projected: true }));
            }
        }

        // a claimed root key included, or columns picked: the root
        // selection is narrowed and must carry the parent key.
        if (rootIncluded || columns.length > 0) {
            for (const { load } of items) {
                if (load.scope.length === 0) {
                    append('', load.parentKey, this.buildField(load.parentKey));
                }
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
     * Whether a joined relation loads the keys its resolvers serve. A
     * backend hydrating every relation by its key alone answers false:
     * the plan then neither loads for a relation nor appends a
     * relation's parent key.
     */
    protected loadsRelationKeys() : boolean {
        return true;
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
        const { key, resolver } = this.keyResolvers ?
            this.keyResolvers.resolve(input) :
            { key: undefined, resolver: undefined };

        // a claimed key is no column: its resolver loads it. A claimed
        // operand of a field condition is refused before the walk
        // (`assertKeyUsage()`).
        if (key && resolver) {
            this.keyReads.push({
                resolver,
                read: {
                    ...key,
                    ...(operator === FieldOperator.EXCLUDE ? { exclude: true } : {}),
                    ...(options.nameSuffixCondition ? { nameSuffixCondition: options.nameSuffixCondition } : {}),
                },
            });

            return;
        }

        const name = this.buildField(input, {
            // Only a genuine client pick narrows an included relation to a
            // sparse selection (#847): excluded fields select nothing, and
            // gate operands (#830) are fetch plumbing, not a projection.
            projected: operator !== FieldOperator.EXCLUDE && !options.operand,
        });

        this.value.push({ name, operator });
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

    buildField(input: string, options: { projected?: boolean } = {}) {
        const rootAlias = this.rootAlias();

        const output = parseField(
            input,
            rootAlias,
            (path) => this.relations.buildAlias(path),
            (path) => this.relations.isRelationPath(path),
        );

        if (output.relation) {
            this.relations.add(output.relation, { projected: options.projected });
        }

        if (output.prefix) {
            return `${this.escapeField(output.prefix)}.${this.escapeField(output.name)}`;
        }

        return this.escapeField(output.name);
    }
}
