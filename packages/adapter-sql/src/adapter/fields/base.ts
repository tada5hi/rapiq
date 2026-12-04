/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, FieldOperator } from '@rapiq/core';
import { parseField } from '../../helpers';
import type {
    IKeyValueTableRegistry,
    KeyValueSelectField,
    KeyValueSelectionPlan,
    KeyValueTableBase,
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

    protected keyValueTableRegistry : IKeyValueTableRegistry | undefined;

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
    setKeyValueTableRegistry(registry: IKeyValueTableRegistry | undefined) {
        this.keyValueTableRegistry = registry;
    }

    /**
     * Whether a key-value table serves `input`.
     *
     * @experimental
     */
    isKeyValueField(input: string) : boolean {
        return !!this.keyValueTableRegistry && !!this.keyValueTableRegistry.resolve(input);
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
     * carry the parent id under the bare parent key: when the selection
     * is narrowed (a served root name included, or columns picked) and
     * lacks `<root>.<parentKey>`, the column is appended (mutating
     * `columns`) and the item marked `appended`, so the load can remove
     * it again. Column includes without a served root name load no flat
     * table, exactly as an unnamed column is not selected. A nested
     * table loads for its included relation or its requested keys,
     * which never narrow the root columns.
     *
     * @experimental
     */
    planKeyValueSelections<T extends KeyValueTableBase = KeyValueTableBase>(columns: string[]) : KeyValueSelectionPlan<T> {
        const registry = this.keyValueTableRegistry as IKeyValueTableRegistry<T> | undefined;

        if (!registry) {
            return { includes: false, items: [] };
        }

        const fields = this.getKeyValueFields();
        const includes = fields.some((field) => field.operator !== FieldOperator.EXCLUDE &&
            !registry.isRelationKey(field.name));

        // a served root name included, or root columns picked: the
        // selection is narrowed and must carry the parent key.
        const narrowed = includes || columns.length > 0;

        return {
            includes,
            items: registry.select(fields, this.relations.getKeyValueRelations())
                // column includes without a served root name load no
                // flat table, exactly as an unnamed column is not
                // selected; a nested table loads for its relation.
                .filter((selection) => typeof selection.table.mount.relation !== 'undefined' ||
                    columns.length === 0 ||
                    includes)
                .map((selection) => {
                    const { relation } = selection.table.mount;
                    const keyValueGate = typeof relation !== 'undefined' && !selection.names ?
                        this.relations.getKeyValueGate(relation) :
                        undefined;

                    if (keyValueGate) {
                        selection = { ...selection, keyValueGate };
                    }

                    const parentKey = selection.table.parentKey || 'id';
                    let appended = false;

                    if (narrowed) {
                        const column = this.buildField(parentKey);

                        if (!columns.includes(column)) {
                            columns.push(column);
                            appended = true;
                        }
                    }

                    return {
                        selection,
                        parentKey,
                        appended,
                    };
                }),
        };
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
