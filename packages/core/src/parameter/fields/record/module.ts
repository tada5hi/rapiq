/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '../../filters';
import type { IField, IFieldVisitor } from './types';

export class Field implements IField {
    readonly name: string;

    readonly operator: string | undefined;

    readonly valueGate: ICondition | undefined;

    readonly keyGate: ICondition | undefined;

    constructor(
        name: string,
        operator?: string,
        valueGate?: ICondition,
        keyGate?: ICondition,
    ) {
        this.name = name;
        this.operator = operator;
        this.valueGate = valueGate;
        this.keyGate = keyGate;
    }

    /**
     * The value gate under its former name.
     *
     * @deprecated use {@link valueGate}; removed in v3 (#1052).
     */
    get condition() : ICondition | undefined {
        return this.valueGate;
    }

    accept<R>(visitor: IFieldVisitor<R>): R {
        return visitor.visitField(this);
    }
}

/**
 * The value gate of `field`: `valueGate`, or the deprecated `condition`
 * of an `IField` implemented before `valueGate` existed. Read a field's
 * value gate through this rather than either property.
 */
export function getValueGate(field: IField) : ICondition | undefined {
    return field.valueGate ?? field.condition;
}
