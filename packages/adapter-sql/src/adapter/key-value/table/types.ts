/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import type { KeyValueMount } from '../mount';

export type KeyValueOperand = {
    value: string,
    /**
     * A further condition on the key-value row for this operand (e.g.
     * `eq('value_type', 'boolean')`), its fields columns of the
     * key-value table.
     */
    condition?: ICondition,
};

export type KeyValueTableBase<ROW extends ObjectLiteral = ObjectLiteral> = {
    /**
     * The condition every row of the table satisfies (e.g.
     * `eq('kind', 'internal')`), its fields columns of the key-value
     * table, rendered by the same rules as a filter. Rows outside it
     * are invisible.
     */
    condition?: ICondition,
    mount: KeyValueMount,
    decode: (row: ROW) => unknown,
    encode: (operand: unknown, name: string) => KeyValueOperand | undefined,
    foreignKey: string,
    parentKey?: string,
    keyColumn?: string,
    valueColumn?: string,
};

export type KeyValueTable<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueTableBase<ROW> & {
    table: string,
};
