/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { createServedKeys, isKeyRelationResolver } from '@rapiq/adapter-kit';
import type { ICondition, ObjectLiteral, Schema } from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    isFilter,
    isFilters,
    isWildcardKey,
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
 * Pass `keyResolvers` to accept the keys the key relation resolvers of
 * the table serve: undotted names of `keys`, `<prefix>.<key>` of a
 * prefix, and in `fields` the prefix itself (a whole-prefix read). A
 * wildcard entry (`'attributes.*'`) must name a column (a
 * JSON map) or the prefix of one of them. A served key backs no sort.
 * A key-value relation (`relations.keyValue`) must be the prefix of one
 * of them: otherwise it would be read as an ordinary relation, its keys
 * as columns of the side table.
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

    // a resolver of another table serves that table, not this one.
    const served = createServedKeys((options.keyResolvers || [])
        .filter(isKeyRelationResolver)
        .filter((resolver) => resolver.owner === table)
        .map((resolver) => resolver.source.mount));
    const isServed = (key: string) => served.has(key);
    const isServedPrefix = (name: string) => served.hasPrefix(name);

    const headOf = (key: string) => {
        const index = key.indexOf('.');

        return index === -1 ? key : key.substring(0, index);
    };

    const checkColumnKey = (key: unknown) => {
        if (typeof key !== 'string' || columns.has(key) || isServed(key)) {
            return;
        }

        // a wildcard entry admits the keys of a map column or of a
        // served prefix.
        if (isWildcardKey(key)) {
            const prefix = key.substring(0, key.length - 2);

            if (!columns.has(prefix) && !isServedPrefix(prefix)) {
                invalid.add(key);
            }

            return;
        }

        const head = headOf(key);

        if (head !== key && relations.has(head)) {
            return;
        }

        invalid.add(key);
    };
    // a served prefix is read whole by the fields (`default: ['id',
    // 'attributes']`), never filtered or sorted by.
    const checkFieldKeys = (keys: string[]) => {
        for (const key of keys) {
            if (!isServedPrefix(key)) {
                checkColumnKey(key);
            }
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

    checkFieldKeys(schema.fields.default);
    checkFieldKeys(schema.fields.allowed);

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

    // a served key backs no sort: the adapter refuses it.
    for (const key of [...schema.sorts.allowed || [], ...schema.sorts.defaultKeys].flat()) {
        if (typeof key === 'string' && !columns.has(key) && isServed(key)) {
            invalid.add(key);
        } else {
            checkColumnKey(key);
        }
    }

    // the allow-list getter folds in every `relations.default` entry. A
    // served prefix is read whole by an include and has no relation
    // below it.
    for (const key of schema.relations.allowed || []) {
        const head = headOf(key);

        if (
            (!relations.has(head) && !isServedPrefix(key)) ||
            (head !== key && isServedPrefix(head))
        ) {
            invalid.add(key);
        }
    }

    // a key-value relation is read from the rows of a prefix resolver:
    // one without such a resolver would be served as an ordinary
    // relation.
    for (const key of schema.relations.keyValue || []) {
        if (!isServedPrefix(key)) {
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
