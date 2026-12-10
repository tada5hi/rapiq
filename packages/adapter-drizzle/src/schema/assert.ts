/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { createServedKeys } from '@rapiq/adapter-kit';
import type {
    FieldType,
    FieldTypeMismatch,
    ICondition,
    ObjectLiteral,
    Schema,
} from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    SchemaError,
    isFieldTypeNarrowing,
    isFilter,
    isFilters,
    isWildcardKey,
} from '@rapiq/core';
import { SchemaTableMismatchError } from '../errors';
import type { Datamodel, DatamodelColumnInput } from '../metadata';
import type { AssertSchemaMatchesTableOptions } from './types';

/**
 * The field type of a drizzle `dataType`. drizzle 1.0 spells it
 * `'<type> <constraint>'` (`'number int32'`, `'string uuid'`,
 * `'object date'`, ...); the bare spellings (`'string'`, `'number'`,
 * `'boolean'`, `'date'`, `'json'`) are read as well. Integer
 * constraints (`int*`, `uint*`, `year`) are `integer`; a `date`,
 * `datetime` or `timestamp` column in string mode stays a `date`.
 * `bigint`, `buffer`, `array`, `custom`, text-encoded numbers
 * (`'string numeric'`, `'string int64'`) and any other data type
 * are not checked.
 */
function deriveColumnType(column: DatamodelColumnInput) : FieldType | undefined {
    const dataType = typeof column === 'string' ? column : column.dataType;

    if (typeof dataType === 'undefined') {
        return undefined;
    }

    const index = dataType.indexOf(' ');
    const type = index === -1 ? dataType : dataType.substring(0, index);
    const constraint = index === -1 ? undefined : dataType.substring(index + 1);

    switch (type) {
        case 'boolean':
            return 'boolean';
        case 'date':
            return 'date';
        case 'json':
            return 'json';
        case 'number':
            if (constraint && /^(?:u?int\d*|year)$/.test(constraint)) {
                return 'integer';
            }

            return 'number';
        case 'string':
            if (!constraint || constraint === 'enum') {
                return 'string';
            }

            if (constraint === 'uuid') {
                return 'uuid';
            }

            if (constraint === 'date' || constraint === 'datetime' || constraint === 'timestamp') {
                return 'date';
            }

            return undefined;
        case 'object':
            if (constraint === 'date') {
                return 'date';
            }

            if (constraint === 'json') {
                return 'json';
            }

            return undefined;
        default:
            return undefined;
    }
}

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
 * A declared field type (`types`) must narrow the type the `dataType`
 * of the column its key names maps to (drizzle 1.0's `'number int32'`
 * is `integer`, `'string uuid'` is `uuid`, `'object date'` and
 * `'string date'` are `date`, `'object json'` is `json`, the bare
 * spellings map to themselves; see `isFieldTypeNarrowing`): `integer`
 * on a `number` column or `uuid` on a `string` one passes, `string`
 * on a `number` column throws a `SchemaError`. A column without a
 * `dataType`, or of another one (`bigint`, `buffer`, `array`, custom),
 * accepts any declaration, and a `filters.arrays` entry on a `string`
 * column accepts `json`.
 * Every mismatch is reported at once.
 *
 * @throws SchemaTableMismatchError carrying every offending key.
 * @throws SchemaError naming every declared type contradicting its
 *         column.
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

    // the resolvers the schema declares and those registered under its
    // name serve its records: the names every resolver naming them
    // serves.
    const registered = [
        ...schema.keyResolvers,
        ...schema.name && options.keyResolvers && Object.hasOwn(options.keyResolvers, schema.name) ?
            options.keyResolvers[schema.name]! :
            [],
    ];
    const served = createServedKeys(registered.flatMap((resolver) => (resolver.keyMount ? [resolver.keyMount] : [])));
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

    // a declared type may narrow the column's type, never contradict
    // it; a key naming no column (a relation path, a served key, a
    // wildcard entry) and a column without a checked data type are
    // not checked. A filters arrays entry is a JSON array held in a
    // string column: `json` (the only type core admits there) passes.
    const arrays = schema.filters.arrays || [];
    const mismatches : FieldTypeMismatch[] = [];

    for (const [key, type] of Object.entries(schema.types || {})) {
        const column = target.columns && Object.hasOwn(target.columns, key) ?
            target.columns[key] :
            undefined;
        const columnType = column ? deriveColumnType(column) : undefined;

        if (
            columnType &&
            !isFieldTypeNarrowing(type, columnType) &&
            !(type === 'json' && columnType === 'string' && arrays.includes(key))
        ) {
            mismatches.push({
                key,
                type,
                column: columnType,
            });
        }
    }

    if (mismatches.length > 0) {
        throw SchemaError.fieldTypeMismatch(mismatches);
    }
}
