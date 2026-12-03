/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral, Schema } from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    isFilter,
    isFilters,
} from '@rapiq/core';
import { SchemaTableMismatchError } from '../errors';
import type { Datamodel } from '../metadata';

/**
 * Verify that every key referenced by the schema exists on the datamodel
 * table: plain keys must be column names, dotted keys must be headed by a
 * relation (the remainder belongs to the related table's own schema), and
 * `relations.allowed` and `relations.default` keys must be relation
 * names, and `filters.arrays` entries must be columns, not relations.
 * A `relations.keyValue` declaration is always reported: drizzle has
 * no key-value relation support, so such a relation would be served as an
 * ordinary one, its keys read as columns of the side table. Turns silent
 * schema/datamodel drift into a boot-time failure.
 *
 * @throws SchemaTableMismatchError carrying every offending key.
 */
export function assertSchemaMatchesTable<
    RECORD extends ObjectLiteral = ObjectLiteral,
>(
    schema: Schema<RECORD>,
    datamodel: Datamodel,
    table: string,
) : void {
    const target = datamodel[table];

    if (!target) {
        throw new AdapterError({
            message: `The table "${table}" is not part of the datamodel.`,
            code: ErrorCode.SCHEMA_UNRESOLVABLE,
        });
    }

    const columns = new Set<string>(Object.keys(target.columns || {}));
    const relations = new Set<string>(Object.keys(target.relations || {}));

    const invalid = new Set<string>();

    const headOf = (key: string) => {
        const index = key.indexOf('.');

        return index === -1 ? key : key.substring(0, index);
    };

    const checkColumnKey = (key: unknown) => {
        if (typeof key !== 'string' || columns.has(key)) {
            return;
        }

        const head = headOf(key);

        if (head !== key && relations.has(head)) {
            return;
        }

        invalid.add(key);
    };
    const checkColumnKeys = (keys: string[] | string[][]) => {
        for (const key of keys.flat()) {
            checkColumnKey(key);
        }
    };
    // a filter key may also name a relation itself: the target of an
    // array operator (`elemMatch(items, ...)`, `size(items, 2)`).
    const checkFilterKey = (key: unknown) => {
        if (typeof key === 'string' && relations.has(key)) {
            return;
        }

        checkColumnKey(key);
    };
    const checkCondition = (condition: ICondition) => {
        if (isFilters(condition)) {
            for (const child of condition.value) {
                checkCondition(child);
            }

            return;
        }

        if (isFilter(condition)) {
            checkFilterKey(condition.field);
        }
    };

    checkColumnKeys(schema.fields.default);
    checkColumnKeys(schema.fields.allowed);

    for (const key of schema.filters.allowed || []) {
        checkFilterKey(key);
    }

    if (schema.filters.default) {
        checkCondition(schema.filters.default);
    }

    // an arrays entry is read as a JSON array column, never a relation:
    // a relation listed there would escape its relation gating, and a
    // name that is no column backs no array.
    for (const name of schema.filters.arrays || []) {
        if (!columns.has(name)) {
            invalid.add(`${schema.name}.filters.arrays:${name}`);
        }
    }

    checkColumnKeys(schema.sorts.allowed);
    checkColumnKeys(schema.sorts.defaultKeys);

    // the allow-list getter folds in every `relations.default` entry.
    for (const key of schema.relations.allowed || []) {
        if (!relations.has(headOf(key))) {
            invalid.add(key);
        }
    }

    for (const key of schema.relations.keyValue || []) {
        invalid.add(key);
    }

    if (invalid.size > 0) {
        throw new SchemaTableMismatchError({
            schema: schema.name,
            table,
            keys: [...invalid],
        });
    }
}
