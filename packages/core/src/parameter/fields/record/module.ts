/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isPromiseLike } from '../../../utils';
import type { ICondition } from '../../filters';
import type { DeferredGate, IField, IFieldVisitor } from './types';

export class Field implements IField {
    readonly name: string;

    readonly operator: string | undefined;

    readonly condition: ICondition | undefined;

    readonly gate: DeferredGate | undefined;

    constructor(
        name: string,
        operator?: string,
        condition?: ICondition,
        gate?: DeferredGate,
    ) {
        this.name = name;
        this.operator = operator;
        this.condition = condition;
        this.gate = gate;
    }

    accept<R>(visitor: IFieldVisitor<R>): R {
        return visitor.visitField(this);
    }
}

/**
 * Compose two deferred gates of one name: a key survives only if both
 * keep it. The result is synchronous when both answers are, and a
 * Promise otherwise. Either side absent yields the other unchanged.
 */
export function composeDeferredGates(
    left: DeferredGate | undefined,
    right: DeferredGate | undefined,
) : DeferredGate | undefined {
    if (!left || !right) {
        return left || right;
    }

    return (names) => {
        const a = left(names);

        let b : ReturnType<DeferredGate>;

        try {
            b = right(names);
        } catch (e) {
            // the right gate failed before the left one settled: keep a
            // pending left result from rejecting unhandled.
            if (isPromiseLike(a)) {
                Promise.resolve(a).catch(() => undefined);
            }

            throw e;
        }

        const intersect = (x: string[], y: string[]) => {
            const kept = new Set(y);

            return x.filter((name) => kept.has(name));
        };

        if (isPromiseLike(a) || isPromiseLike(b)) {
            return Promise.all([a, b]).then(([x, y]) => intersect(x, y));
        }

        return intersect(a, b);
    };
}
