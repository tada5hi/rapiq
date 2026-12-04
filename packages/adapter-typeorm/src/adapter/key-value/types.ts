/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import type { SqlKeyValueSourceBase } from '@rapiq/adapter-sql';
import type { EntityTarget } from 'typeorm';

/**
 * A key-value table serving names from `(name, value)` rows of an
 * entity, on every entity of its owner a query reaches: the root
 * (`locale`) and each joined relation path whose target is the owner
 * (`user.locale`). The owner is `parent`, else the target of the
 * many-to-one relation of `target` whose join column is `foreignKey`;
 * a table resolving neither is owned by the root of the query it is
 * used on. `foreignKey`, `keyColumn`, `valueColumn` and the fields of
 * `condition` (also of the condition an `encode` returns) are property
 * names of `target`; `parentKey` is a property of the owner and
 * defaults to its single primary column.
 */
export type TypeormKeyValueSource<ROW extends ObjectLiteral = ObjectLiteral> = SqlKeyValueSourceBase<ROW> & {
    target: EntityTarget<ROW>,
    /**
     * The entity owning the rows, when `target` has no many-to-one
     * relation whose join column is `foreignKey`.
     */
    parent?: EntityTarget<any>,
    /**
     * Turns a loaded row into the value mounted on the entity. The row
     * carries the target's selected columns plus `foreignKey`,
     * `keyColumn`, `valueColumn` and the `condition` fields, even when one is
     * declared `select: false`; any other `select: false` column is not
     * loaded.
     */
    decode: (row: ROW) => unknown,
};
