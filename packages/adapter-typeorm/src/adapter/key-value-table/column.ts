/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, ErrorCode, ErrorMessage } from '@rapiq/core';
import type { EntityMetadata } from 'typeorm';

/**
 * The column name a key-value table descriptor names by its property on
 * the target entity (`userId` -> `user_id`).
 *
 * @internal
 */
export function findKeyValueColumnName(metadata: EntityMetadata, property: string) : string {
    const found = metadata.findColumnWithPropertyPath(property);

    if (!found) {
        // a descriptor naming no column of its target is a server
        // configuration fault, not a client error.
        throw new AdapterError({
            message: ErrorMessage.keyValueTablePropertyMissing(metadata.name, property),
            code: ErrorCode.NONE,
        });
    }

    return found.databaseName;
}

/**
 * Whether `property` reaches a column of `metadata` only through a
 * relation: a relation without an own column property (its join column
 * is virtual), or a relation whose join column is a property under
 * another name. The loads read the foreign key off the loaded rows by
 * that property, which a relation leaves unset.
 *
 * @internal
 */
export function isKeyValueRelationProperty(metadata: EntityMetadata, property: string) : boolean {
    const found = metadata.findColumnWithPropertyPath(property);

    if (!found) {
        return false;
    }

    return found.isVirtual || found.propertyPath !== property;
}

/**
 * The descriptor properties the loads read off each row by name: an
 * embedded path (`meta.parentId`) is no own property of the row.
 *
 * @internal
 */
export function findKeyValueEmbeddedProperties(table: {
    foreignKey: string,
    keyColumn?: string,
    valueColumn?: string,
}) : string[] {
    return [
        table.foreignKey,
        table.keyColumn || 'name',
        table.valueColumn || 'value',
    ].filter((property) => typeof property === 'string' && property.includes('.'));
}
