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

    readonly condition: ICondition | undefined;

    readonly nameSuffixCondition: ICondition | undefined;

    readonly internal: boolean;

    constructor(
        name: string,
        operator?: string,
        condition?: ICondition,
        nameSuffixCondition?: ICondition,
        internal?: boolean,
    ) {
        this.name = name;
        this.operator = operator;
        this.condition = condition;
        this.nameSuffixCondition = nameSuffixCondition;
        this.internal = !!internal;
    }

    accept<R>(visitor: IFieldVisitor<R>): R {
        return visitor.visitField(this);
    }
}
