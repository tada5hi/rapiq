/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, KeyValueSource, ObjectLiteral } from '@rapiq/core';

export type SqlKeyValueSourceBase<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueSource<ROW> & {
    /**
     * The condition every row of the table satisfies (e.g.
     * `eq('kind', 'internal')`), its fields columns of the key-value
     * table, rendered by the same rules as a filter. Rows outside it
     * are invisible.
     */
    condition?: ICondition,
    foreignKey: string,
    parentKey?: string,
    keyColumn?: string,
    valueColumn?: string,
};

export type SqlKeyValueSource<ROW extends ObjectLiteral = ObjectLiteral> = SqlKeyValueSourceBase<ROW> & {
    table: string,
    /**
     * The relation paths whose entities own the rows (dotted for a
     * deeper one, e.g. `session.user`; `''` for the query root): a
     * served name is answered as `<path>.<name>` (`<name>` at the
     * root), correlated on that relation's alias and parent key.
     * Default: `['']`, the query root only. A nested mount
     * (`nestedKeyValueMount()`) serves the root only.
     */
    paths?: string[],
};

