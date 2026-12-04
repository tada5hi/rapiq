/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { composeDeferredGates } from '../../fields/record/module';
import type { IRelation, IRelationVisitor, KeyValueGate } from './types';

export class Relation implements IRelation {
    readonly name: string;

    readonly keyValueGate: KeyValueGate | undefined;

    constructor(name: string, keyValueGate?: KeyValueGate) {
        this.name = name;
        this.keyValueGate = keyValueGate;
    }

    accept<R>(visitor: IRelationVisitor<R>) : R {
        return visitor.visitRelation(this);
    }
}

/**
 * Compose two key gates of one relation: a key survives only if both
 * keep it. The result is synchronous when both answers are, and a
 * Promise otherwise. Either side absent yields the other unchanged.
 *
 * @deprecated use {@link composeDeferredGates}.
 */
export function composeKeyValueGates(
    left: KeyValueGate | undefined,
    right: KeyValueGate | undefined,
) : KeyValueGate | undefined {
    return composeDeferredGates(left, right);
}
