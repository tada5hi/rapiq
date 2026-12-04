import type { FieldsInterpreterOptions } from './types';
/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IField,
    IFieldVisitor,
    IFields,
    IFieldsVisitor,
} from '@rapiq/core';
import {
    FieldOperator,
    ITSELF,
    collectConditionFields,
} from '@rapiq/core';
import type { IFieldsAdapter } from '../adapter';

export class FieldsVisitor implements IFieldsVisitor<IFieldsAdapter>,
IFieldVisitor<IFieldsAdapter> {
    protected adapter: IFieldsAdapter;

    protected options: FieldsInterpreterOptions = {};

    constructor(
        adapter: IFieldsAdapter,
        options: FieldsInterpreterOptions = {},
    ) {
        this.adapter = adapter;
        this.options = options;
    }

    visitField(expr: IField): IFieldsAdapter {
        if (expr.nameSuffixCondition) {
            this.adapter.add(expr.name, expr.operator as FieldOperator, { nameSuffixCondition: expr.nameSuffixCondition });
        } else {
            this.adapter.add(expr.name, expr.operator as FieldOperator);
        }

        return this.adapter;
    }

    visitFields(expr: IFields): IFieldsAdapter {
        for (const item of expr.value) {
            item.accept(this);
        }

        this.projectConditionOperands(expr);

        return this.adapter;
    }

    /**
     * Force-project the leaf columns a field condition reads
     * (`Field.condition`, rapiq#830). The condition is applied after the
     * fetch (e.g. by `@rapiq/adapter-memory`'s `applyFieldConditions`)
     * against the rows this selection produces; under a sparse fieldset a
     * missing operand would over-redact an eq-style condition and let a
     * negated condition disclose, because negations match missing
     * operands. Operands take the same code path as ordinary columns, so
     * escaping, relation aliasing and auto-joins apply.
     */
    protected projectConditionOperands(expr: IFields) : void {
        // An excluded field is never projected, so its condition never
        // applies post-fetch. Without any included field carrying a
        // condition there is nothing to do: an empty node selects
        // everything anyway.
        const conditioned = expr.value.filter(
            (item) => !!item.condition && item.operator !== FieldOperator.EXCLUDE,
        );

        if (conditioned.length === 0) {
            return;
        }

        const selected = new Set<string>();

        for (const item of expr.value) {
            if (item.operator !== FieldOperator.EXCLUDE) {
                selected.add(item.name);
            }
        }

        for (const item of conditioned) {
            // A condition is evaluated against the record its field is
            // read from: a condition on `items.secret` has operands
            // relative to the item record, so operand `kind` becomes column
            // `items.kind`.
            const scope = this.scopeOf(item.name);

            for (const operand of collectConditionFields(item.condition)) {
                // ITSELF addresses the record (or bound element) itself,
                // never a projectable column.
                if (operand === ITSELF) {
                    continue;
                }

                const column = scope.length > 0 ? `${scope}.${operand}` : operand;

                if (selected.has(column)) {
                    continue;
                }

                selected.add(column);
                this.adapter.add(column, undefined, { operand: true });
            }
        }
    }

    /**
     * The relation path of the records a field is read from: the
     * adapter's reading of the key, else everything before its last dot.
     */
    protected scopeOf(name: string) : string {
        if (this.adapter.scopeOf) {
            return this.adapter.scopeOf(name);
        }

        const index = name.lastIndexOf('.');

        return index === -1 ? '' : name.substring(0, index);
    }
}
