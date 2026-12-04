/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '../parameter';
import type { ObjectLiteral } from '../types';
import type { KeyValueMount } from './mount';

export type KeyValueOperand = {
    value: string,
    /**
     * A further condition on the stored entry for this operand (e.g.
     * `eq('value_type', 'boolean')`), its fields named in the storage
     * vocabulary of the adapter.
     */
    condition?: ICondition,
};

/**
 * The backend-neutral part of a key-value source: how its names mount
 * onto an entity and how a stored entry decodes or an operand encodes.
 * Each adapter extends it with the storage it reads from.
 *
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export type KeyValueSource<ROW extends ObjectLiteral = ObjectLiteral> = {
    mount: KeyValueMount,
    decode: (row: ROW) => unknown,
    encode: (operand: unknown, name: string) => KeyValueOperand | undefined,
};
