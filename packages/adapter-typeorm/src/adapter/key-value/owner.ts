/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DataSource, EntityMetadata } from 'typeorm';
import type { TypeormKeyTableResolverOptions } from './types';

/**
 * The entity whose rows a key-value table hangs off: `parent` when
 * set, else the target of the many-to-one relation of the table's
 * target whose join column is `foreignKey` (by property or database
 * name). Undefined when neither resolves: the resolver then refuses
 * itself (`featureUnsupported('key-value:owner')`), as it would claim
 * its keys on every root.
 *
 * @internal
 */
export function resolveKeyValueOwner(
    connection: DataSource,
    table: Pick<TypeormKeyTableResolverOptions<any>, 'target' | 'parent' | 'foreignKey'>,
) : EntityMetadata | undefined {
    if (typeof table.parent !== 'undefined') {
        return connection.getMetadata(table.parent);
    }

    if (typeof table.target === 'undefined' || !connection.hasMetadata(table.target)) {
        return undefined;
    }

    const target = connection.getMetadata(table.target);

    for (const relation of target.manyToOneRelations) {
        const found = relation.joinColumns.some((column) => !!column.referencedColumn && (
            column.propertyName === table.foreignKey ||
            column.databaseName === table.foreignKey
        ));

        if (found) {
            return relation.inverseEntityMetadata;
        }
    }

    return undefined;
}

/**
 * Whether `entity` is `owner` or inherits from it (single-table
 * inheritance: a child entity shares its parent's rows and primary
 * key, so a table owned by the parent hangs off the child's rows too).
 *
 * @internal
 */
export function isKeyValueOwnerOf(entity: EntityMetadata, owner: EntityMetadata) : boolean {
    let current : EntityMetadata | undefined = entity;

    while (current) {
        if (current === owner) {
            return true;
        }

        current = current.parentEntityMetadata;
    }

    return false;
}

/**
 * The entities a table owned by `owner` serves: the owner and every
 * entity inheriting from it. A table owned by a child entity serves
 * neither its parent nor a sibling.
 *
 * @internal
 */
export function expandKeyValueOwner(connection: DataSource, owner: EntityMetadata) : EntityMetadata[] {
    return [
        owner,
        ...connection.entityMetadatas.filter((entity) => entity !== owner && isKeyValueOwnerOf(entity, owner)),
    ];
}
