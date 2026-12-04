/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import type { KeyValueTableBase } from '@rapiq/adapter-sql';
import type { EntityTarget } from 'typeorm';

/**
 * A key-value table serving undotted root keys from `(name, value)`
 * rows of an entity. `foreignKey`, `keyColumn`, `valueColumn` and the
 * fields of `condition` (also of the condition an `encode` returns)
 * are property names of `target`; `parentKey` is a property of the
 * root entity and defaults to its single primary column.
 */
export type TypeormKeyValueTable<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueTableBase<ROW> & {
    target: EntityTarget<ROW>,
    /**
     * Turns a loaded row into the value mounted on the entity. The row
     * carries the target's selected columns plus `foreignKey`,
     * `keyColumn`, `valueColumn` and the `condition` fields, even when one is
     * declared `select: false`; any other `select: false` column is not
     * loaded.
     */
    decode: (row: ROW) => unknown,
};
