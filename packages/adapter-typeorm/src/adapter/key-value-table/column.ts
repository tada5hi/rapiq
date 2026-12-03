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
