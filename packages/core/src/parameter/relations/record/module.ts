/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IRelation, IRelationVisitor, RelationKeysValidator } from './types';

export class Relation implements IRelation {
    readonly name: string;

    readonly validateKeys: RelationKeysValidator | undefined;

    constructor(name: string, validateKeys?: RelationKeysValidator) {
        this.name = name;
        this.validateKeys = validateKeys;
    }

    accept<R>(visitor: IRelationVisitor<R>) : R {
        return visitor.visitRelation(this);
    }
}

function isPromiseLike(input: unknown) : input is PromiseLike<string[]> {
    return input !== null &&
        typeof input === 'object' &&
        typeof (input as { then?: unknown }).then === 'function';
}

/**
 * Compose two key gates of one relation: a key survives only if both
 * keep it. The result is synchronous when both answers are, and a
 * Promise otherwise. Either side absent yields the other unchanged.
 */
export function composeRelationKeysValidators(
    left: RelationKeysValidator | undefined,
    right: RelationKeysValidator | undefined,
) : RelationKeysValidator | undefined {
    if (!left || !right) {
        return left || right;
    }

    return (keys) => {
        const a = left(keys);

        let b : ReturnType<RelationKeysValidator>;

        try {
            b = right(keys);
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

            return x.filter((key) => kept.has(key));
        };

        if (isPromiseLike(a) || isPromiseLike(b)) {
            return Promise.all([a, b]).then(([x, y]) => intersect(x, y));
        }

        return intersect(a, b);
    };
}
