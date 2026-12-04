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
import type { AssertSchemaMatchesTableOptions } from './types';

/**
 * Verify that every key referenced by the schema exists on the datamodel
 * table: plain keys must be column names, dotted keys must be headed by a
 * relation (the remainder belongs to the related table's own schema), and
 * `relations.allowed` and `relations.default` keys must be relation
 * names, and `filters.arrays` entries must be columns, not relations.
 * Turns silent schema/datamodel drift into a boot-time failure.
 *
 * Pass `keyValueSources` to accept the names the sources of the table
 * serve (undotted names of a flat mount, `<relation>.<key>` of a nested
 * one). A key-value relation (`relations.keyValue`) must be served by a
 * nested mount of one of them, otherwise it is reported: it would be
 * read as an ordinary relation, its keys as columns of the side table.
 * A served name backs no sort.
 *
 * @throws SchemaTableMismatchError carrying every offending key.
 */
export function assertSchemaMatchesTable<
    RECORD extends ObjectLiteral = ObjectLiteral,
>(
    schema: Schema<RECORD>,
    datamodel: Datamodel,
    table: string,
    options: AssertSchemaMatchesTableOptions = {},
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

    // a source of another table serves that table, not this one.
    const sources = (options.keyValueSources || []).filter((source) => source.table === table);
    const isServedRelation = (name: string) => sources.some((source) => source.mount.relation === name);
    const isServed = (key: string) => sources.some(
        (source) => (typeof source.mount.relation !== 'undefined' || !key.includes('.')) &&
            typeof source.mount.resolve(key) !== 'undefined',
    );

    const headOf = (key: string) => {
        const index = key.indexOf('.');

        return index === -1 ? key : key.substring(0, index);
    };

    const checkColumnKey = (key: unknown) => {
        if (typeof key !== 'string' || columns.has(key) || isServed(key)) {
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

    // a served name backs no sort: the adapter refuses it.
    for (const key of [...schema.sorts.allowed || [], ...schema.sorts.defaultKeys].flat()) {
        if (typeof key === 'string' && !columns.has(key) && isServed(key)) {
            invalid.add(key);
        } else {
            checkColumnKey(key);
        }
    }

    // the allow-list getter folds in every `relations.default` entry.
    for (const key of schema.relations.allowed || []) {
        const head = headOf(key);

        // a served relation has no relation below it.
        if (
            (!relations.has(head) && !isServedRelation(key)) ||
            (head !== key && isServedRelation(head))
        ) {
            invalid.add(key);
        }
    }

    // a key-value relation is read from the rows of a nested mount's
    // source: one without such a source can never be served.
    for (const key of schema.relations.keyValue || []) {
        if (!isServedRelation(key)) {
            invalid.add(key);
        }
    }

    if (invalid.size > 0) {
        throw new SchemaTableMismatchError({
            schema: schema.name,
            table,
            keys: [...invalid],
        });
    }
}
