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
 * entity they hang off (see `keyTableResolver()`). `foreignKey`,
 * `keyColumn`, `valueColumn` and the fields of `condition` (also of the
 * condition an `encode` returns) are property names of `target`;
 * `reference` is a property of the owner and defaults to its single
 * primary column.
 */
export type TypeormKeyTableResolverOptions<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueSourceOptions<ROW> & {
    /**
     * The entity of the rows.
     */
    target: EntityTarget<ROW>,
    /**
     * The property of `target` naming the parent record of a row.
     */
    foreignKey: string,
    /**
     * The entity owning the rows. Required when `target` has no
     * many-to-one relation whose join column is `foreignKey`: the adapter
     * refuses such a resolver without it when it is constructed
     * (`featureUnsupported('key-value:owner')`).
     */
    parent?: EntityTarget<any>,
    /**
     * The property of the owner the foreign key references: the
     * reference of the loads. Default: the owner's single primary column.
     */
    reference?: string,
};
