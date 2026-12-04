/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, FieldOperator, selectKeyValueLoads } from '@rapiq/core';
import type { IKeyValueSourceRegistry, KeyValueSelectField, KeyValueSelection } from '@rapiq/core';
import { parseField } from '../../helpers';
import type {
    KeyValueSelectionPlan,
    SqlKeyValueSourceBase,
} from '../key-value';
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
     * Requested keys served by a key-value table, kept with their
     * operator; they never reach the selection columns.
     */
    protected keyValueFields : KeyValueSelectField[];

    protected keyValueSourceRegistry : IKeyValueSourceRegistry<SqlKeyValueSourceBase> | undefined;

    // -----------------------------------------------------------

    protected constructor(
        relations: RELATIONS,
    ) {
        this.relations = relations;
        this.value = [];
        this.keyValueFields = [];
    }

    // -----------------------------------------------------------

    clear() {
        this.value = [];
        this.keyValueFields = [];
    }

    // -----------------------------------------------------------

    /**
     * @experimental
     */
    setKeyValueSourceRegistry(registry: IKeyValueSourceRegistry<SqlKeyValueSourceBase> | undefined) {
        this.keyValueSourceRegistry = registry;
    }

    /**
     * Whether a key-value table serves `input`.
     *
     * @experimental
     */
    isKeyValueField(input: string) : boolean {
        return !!this.keyValueSourceRegistry && !!this.keyValueSourceRegistry.resolve(input);
    }

    /**
     * The requested keys a key-value table serves (wire names).
     *
     * @experimental
     */
    getKeyValueFields() : KeyValueSelectField[] {
        return [...this.keyValueFields];
    }

    /**
     * Pick the key-value loads for the selection `columns`. Records
     * carry the parent id under the bare parent key.
     *
     * The root: when the selection is narrowed (a served root name
     * included, or columns picked) and lacks `<root>.<parentKey>`, the
     * column is appended (mutating `columns`) and the item marked
     * `appended`, so the load can remove it again. Column includes
     * without a served root name load no flat table, exactly as an
     * unnamed column is not selected. A nested mount loads for its
     * included relation or its requested keys, which never narrow the
     * root columns.
     *
     * A joined relation (`scope`): an included relation without a
     * fieldset loads every served name of its tables, a requested
     * served name of it (`user.locale`) only the requested, column
     * picks of it without a served name nothing (as at the root); a
     * relation joined only for a filter loads nothing. When a served
     * name of the relation is included and its selection lacks
     * `<scopeAlias>.<parentKey>`, the column is appended and the item
     * marked `appended`; the parent key is then stripped from the
     * relation's records after the merge. These appends run before the
     * root's, so a relation's parent key narrows the root like any
     * column pick of the relation.
     *
     * @experimental
     */
    planKeyValueSelections<T extends SqlKeyValueSourceBase = SqlKeyValueSourceBase>(columns: string[]) : KeyValueSelectionPlan<T> {
        const registry = this.keyValueSourceRegistry as IKeyValueSourceRegistry<T> | undefined;

        if (!registry) {
            return { includes: false, items: [] };
        }

        const fields = this.getKeyValueFields();
        const included = new Set<string>();
        let includes = false;

        for (const field of fields) {
            if (field.operator === FieldOperator.EXCLUDE) {
                continue;
            }

            const scope = this.scopeOfKeyValueField(registry, field.name);

            if (scope.length > 0) {
                included.add(scope);
            } else if (!registry.isRelationKey(field.name)) {
                includes = true;
            }
        }

        const relations = this.relations.getKeyValueRelations()
            .map((name) => ({ name, keyValueGate: this.relations.getKeyValueGate(name) }));

        // a requested served name of a relation loads like a column
        // pick of it, which joins and selects the relation even
        // without an include; a relation joined only by a filter is
        // neither. The root is narrowed by picked columns, which a
        // served name of a relation adds to through its parent key
        // (appended below); a key of a nested mount never narrows it.
        // A relation is narrowed by a picked column of its alias.
        const selections = selectKeyValueLoads(registry, fields, {
            relations,
            scopes: this.relations.getIncludedPaths(),
            narrowed: (scope) => {
                if (scope.length === 0) {
                    return columns.length > 0 || included.size > 0;
                }

                const prefix = `${this.escapeField(this.relations.buildAlias(scope))}.`;

                return columns.some((column) => column.startsWith(prefix));
            },
        });

        type Item = KeyValueSelectionPlan<T>['items'][number];
        const items = new Map<KeyValueSelection<T>, Item>();
        const scoped = this.loadsKeyValueRelations();

        for (const selection of selections) {
            if (selection.scope.length === 0 || !scoped) {
                continue;
            }

            const parentKey = selection.source.parentKey || 'id';
            let appended = false;

            if (included.has(selection.scope)) {
                const column = this.buildField(`${selection.scope}.${parentKey}`, { projected: true });

                if (!columns.includes(column)) {
                    columns.push(column);
                    appended = true;
                }
            }

            items.set(selection, {
                selection,
                parentKey,
                appended,
            });
        }

        // a served root name included, or columns picked: the root
        // selection is narrowed and must carry the parent key.
        const narrowed = includes || columns.length > 0;

        for (const selection of selections) {
            if (selection.scope.length > 0) {
                continue;
            }

            const parentKey = selection.source.parentKey || 'id';
            let appended = false;

            if (narrowed) {
                const column = this.buildField(parentKey);

                if (!columns.includes(column)) {
                    columns.push(column);
                    appended = true;
                }
            }

            items.set(selection, {
                selection,
                parentKey,
                appended,
            });
        }

        return {
            includes,
            items: selections
                .map((selection) => items.get(selection))
                .filter((item): item is Item => typeof item !== 'undefined'),
        };
    }

    /**
     * Whether a joined relation loads the served names of its owner's
     * tables. A backend hydrating every relation by its key alone
     * answers false: the plan then neither loads for a relation nor
     * appends a relation's parent key.
     */
    protected loadsKeyValueRelations() : boolean {
        return true;
    }

    /**
     * The scope a requested served key addresses: `''` for the root
     * (a flat or a nested mount), else the relation path before its
     * name.
     */
    protected scopeOfKeyValueField(registry: IKeyValueSourceRegistry<SqlKeyValueSourceBase>, name: string) : string {
        const resolved = registry.resolve(name);

        return resolved ? resolved.scope : '';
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
        if (this.isKeyValueField(input)) {
            // a gate operand is force-projected for a post-fetch check;
            // a served key is no column the statement could project.
            if (options.operand) {
                throw AdapterError.featureUnsupported('fields:condition-key-value');
            }

            this.keyValueFields.push({ name: input, operator });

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
