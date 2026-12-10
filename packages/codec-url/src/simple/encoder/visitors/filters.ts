/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { encodeFilterWireValue } from '@rapiq/parser-simple';
import type {
    IFilter,
    IFilterVisitor,
    IFilters,
    IFiltersVisitor,
} from '@rapiq/core';
import {
    AdapterError,
    FilterCompoundOperator,
    isFilter,
    isFilters,
} from '@rapiq/core';

import { URLParameter } from '../../../constants';
import type { FieldTypeLookup } from '../../../utils';
import { castFilterEncodeValue } from '../../../utils';
import { RecordSerializer } from '../serializer';

export class FiltersVisitor implements IFiltersVisitor<RecordSerializer>,
IFilterVisitor<RecordSerializer> {
    protected serializer : RecordSerializer;

    /**
     * The field types of the schema a schema-aware encode pass decodes
     * with; the value of a typed field is encoded as its cast value,
     * without scalar coercion.
     */
    protected typeOf : FieldTypeLookup | undefined;

    constructor(serializer? : RecordSerializer) {
        this.serializer = serializer || new RecordSerializer(
            URLParameter.FILTERS,
        );
    }

    setFieldTypeLookup(input?: FieldTypeLookup) : void {
        this.typeOf = input;
    }

    visitFilters(expr: IFilters): RecordSerializer {
        // subset law: the simple wire dialect expresses flat root-AND
        // condition sets only — anything else must fail loudly instead
        // of silently flattening into changed semantics.
        if (
            expr.operator === FilterCompoundOperator.OR &&
            expr.value.length > 1
        ) {
            throw AdapterError.featureUnsupported('filters:or');
        }

        // a negated group (or any non-and/or compound) has no simple
        // wire form at all — serializing its children positively would
        // silently drop the negation.
        if (
            expr.operator !== FilterCompoundOperator.AND &&
            expr.operator !== FilterCompoundOperator.OR
        ) {
            throw AdapterError.featureUnsupported(`filters:${expr.operator}`);
        }

        for (const value of expr.value) {
            if (isFilters(value)) {
                throw AdapterError.featureUnsupported('filters:compound');
            }

            if (isFilter(value)) {
                value.accept(this);

                continue;
            }

            throw AdapterError.conditionDetached(value.operator);
        }

        return this.serializer;
    }

    visitFilter(expr: IFilter<string, unknown>): RecordSerializer {
        // the wire record holds one condition per field — a second
        // one would silently overwrite the first (changed semantics).
        if (this.serializer.has(expr.field)) {
            throw AdapterError.featureUnsupported('filters:field:duplicate');
        }

        // the wire grammar (marker spelling, raw LIKE text, collision
        // verification) is owned by @rapiq/parser-simple — a Filter
        // leaf structurally satisfies the codec's condition input.
        const type = this.typeOf ? this.typeOf(expr.field) : undefined;

        if (!type) {
            this.serializer.set(expr.field, encodeFilterWireValue(expr));

            return this.serializer;
        }

        // a typed field reads its value as text, the null literal as
        // the null check except on a string field (the text 'null').
        const value = castFilterEncodeValue(type, expr.operator, expr.value);

        if (type !== 'string' && isNullText(value)) {
            throw AdapterError.featureUnsupported('filters:value:null');
        }

        this.serializer.set(expr.field, encodeFilterWireValue({
            operator: expr.operator,
            field: expr.field,
            value,
        }, {
            coerce: false,
            nullText: type === 'string',
        }));

        return this.serializer;
    }
}

/**
 * The text 'null' (an enum member, say) of a typed field other than
 * a string one, which the wire would read back as the null check.
 */
function isNullText(input: unknown) : boolean {
    if (Array.isArray(input)) {
        return input.some((element) => isNullText(element));
    }

    return typeof input === 'string' && input.trim().toLowerCase() === 'null';
}
