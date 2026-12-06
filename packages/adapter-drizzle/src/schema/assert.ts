/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { createKeyDeclarationMount, createServedKeys, isKeyRelationResolver } from '@rapiq/adapter-kit';
import type { ICondition, ObjectLiteral, Schema } from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    isFilter,
    isFilters,
    isKeyDeclaration,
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
 * Pass `keyResolvers` to accept the keys the key relation resolvers
 * registered under the schema's name serve: undotted names of `keys`, `<prefix>.<key>` of a
 * prefix, and in `fields` the prefix itself (a whole-prefix read). A
 * wildcard entry (`'attributes.*'`) must name a column (a JSON map) or
 * the prefix of one of them. A served key backs no sort, and a served
 * prefix is no relation (`relations.allowed`).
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

    // the resolvers registered under the schema serve its records.
    const registered = schema.name && options.keyResolvers && Object.hasOwn(options.keyResolvers, schema.name) ?
        options.keyResolvers[schema.name]! :
        [];
    const served = createServedKeys([
        ...registered.filter(isKeyRelationResolver).map((resolver) => resolver.source.mount),
        // a declared key serves its name, or the keys below its prefix.
        ...registered.filter(isKeyDeclaration).map((declaration) => createKeyDeclarationMount(declaration)),
    ]);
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

    // the allow-list getter folds in every `relations.default` entry.
    for (const key of schema.relations.allowed || []) {
        if (!relations.has(headOf(key))) {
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
