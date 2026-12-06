/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    ErrorCode,
    buildIssue,
    toIssuePath,
} from '@rapiq/core';
import type { EntityMetadata, SelectQueryBuilder } from 'typeorm';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata.js';

/**
 * The column types holding a map of keys: the JSON types and the
 * postgres `hstore`.
 */
const MAP_COLUMN_TYPES : ReadonlySet<unknown> = new Set(['json', 'jsonb', 'simple-json', 'hstore']);

/**
 * Whether a column holds a map of keys (a JSON or `hstore` column),
 * whose keys a wildcard entry over it (`'prefs.*'`) admits.
 */
export function isMapColumn(column: ColumnMetadata) : boolean {
    return MAP_COLUMN_TYPES.has(column.type);
}

/**
 * The entity a relation path (`member.team`) of `root` reaches, the
 * root itself for `''`; undefined when a segment is no relation. This
 * is the walk the relations adapter joins along, so a path resolves
 * here exactly when the adapter can join it: a relation declared
 * inside an embedded (`profile.user`) is no relation of its entity
 * under its first segment, so it neither joins nor reaches records.
 */
export function findRelationPathMetadata(root: EntityMetadata, path: string) : EntityMetadata | undefined {
    if (path.length === 0) {
        return root;
    }

    let current = root;

    for (const segment of toIssuePath(path)) {
        const relation = current.findRelationWithPropertyPath(segment);

        if (!relation) {
            return undefined;
        }

        current = relation.inverseEntityMetadata;
    }

    return current;
}

/**
 * The column a key below a column of `root` would read from
 * (`prefs.theme` below the JSON column `prefs`, `team.settings.color`
 * below `settings` of the relation `team`); undefined for a column, an
 * embedded column, a relation path, or a path no column heads. A
 * relation is walked before a column is looked up, so the join column
 * of a many-to-one relation never counts as the column of its path.
 */
export function findMapColumnOfKey(root: EntityMetadata, path: string) : string | undefined {
    const segments = toIssuePath(path);
    let current = root;

    for (let i = 0; i < segments.length; i++) {
        const rest = segments.slice(i).join('.');
        const isColumn = current.columns.some((column) => column.propertyPath === rest);

        if (isColumn) {
            return undefined;
        }

        const relation = current.findRelationWithPropertyPath(segments[i] as string);

        if (relation) {
            current = relation.inverseEntityMetadata;

            continue;
        }

        for (let j = i + 1; j < segments.length; j++) {
            const head = segments.slice(i, j).join('.');
            const isHeadColumn = current.columns.some((column) => column.propertyPath === head);

            if (isHeadColumn) {
                return head;
            }
        }

        return undefined;
    }

    return undefined;
}

/**
 * Refuse a key below a column of the root's entity graph
 * (`featureUnsupported('<parameter>:map-key')`): the column is a map (a
 * JSON column), and its keys are no columns of their own. The key came
 * from the client, so the error carries an issue trace and is answered
 * with a 400. A whole read of the column, or a key resolver serving its
 * keys, is the way to read them.
 */
export function assertNoMapKey(
    queryBuilder: SelectQueryBuilder<any>,
    key: string,
    parameter: 'fields' | 'filters' | 'sorts',
) : void {
    const { mainAlias } = queryBuilder.expressionMap;

    if (!mainAlias || !mainAlias.hasMetadata) {
        return;
    }

    const column = findMapColumnOfKey(mainAlias.metadata, key);

    if (typeof column === 'undefined') {
        return;
    }

    const feature = `${parameter}:map-key`;
    const message = `The key ${key} is below the column ${column}: read the column whole, or serve its keys through a key resolver.`;

    throw new AdapterError({
        message,
        code: ErrorCode.FEATURE_UNSUPPORTED,
        feature,
        issues: [buildIssue({
            code: ErrorCode.FEATURE_UNSUPPORTED,
            path: toIssuePath(key),
            message,
        })],
    });
}
