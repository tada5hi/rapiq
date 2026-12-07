/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueSourceOptions } from '@rapiq/adapter-kit';
import type { ObjectLiteral } from '@rapiq/core';
import type { EntityTarget } from 'typeorm';

/**
 * A table of `(name, value)` rows of an entity serving keys of the
 * records they hang off (see `keyTableResolver()`), registered under the
 * schema of those records. `foreignKey`, `keyColumn`, `valueColumn`,
 * `filterColumn` and the fields of `condition` (also of the condition an
 * `encode` returns) are property names of `target`; `reference` is a property of the
 * records and defaults to the single primary column of their entity.
 */
export type TypeormKeyTableResolverOptions<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueSourceOptions<ROW> & {
    /**
     * The entity of the rows.
     */
    target: EntityTarget<ROW>,
    /**
     * The property of `target` naming the record a row hangs off.
     */
    foreignKey: string,
    /**
     * The property of the records the foreign key references: the
     * reference of the loads. Default: the single primary column of
     * their entity.
     */
    reference?: string,
};
