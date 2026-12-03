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
 * `where` keys (also those an `encode` returns) are property names of
 * `target`; `parentKey` is a property of the root entity and defaults
 * to its single primary column.
 */
export type KeyValueTable<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueTableBase<ROW> & {
    target: EntityTarget<ROW>,
};
