/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { createServedKeys } from '@rapiq/adapter-kit';
import type {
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
import { SchemaModelMismatchError } from '../errors';
import type { DatamodelInput, ModelInput } from '../metadata';
import { normalizeDatamodel, resolveModelName } from '../metadata';
import { deriveModelFieldType } from './field-type';
import type { AssertSchemaMatchesModelOptions } from './types';

const RELATION_KIND = 'object';

/**
 * Verify that every key referenced by the schema exists on the model:
 * plain keys must be scalar or enum field names, dotted keys must be
 * headed by a relation (the remainder belongs to the related model's
 * own schema), and `relations.allowed` and `relations.default` keys
 * must be relation field names, and `filters.arrays` entries must be
 * scalar fields, not relations. Turns silent schema/model drift (e.g.
 * a renamed field) into a boot-time failure instead of a dead
 * allow-list entry or a runtime validation error.
 *
 * Pass `keyResolvers` to accept the keys the key relation resolvers
 * registered under the schema's name serve: undotted names of `keys`, `<prefix>.<key>` of a
 * prefix, and in `fields` the prefix itself (a whole-prefix read). A
 * wildcard entry (`'attributes.*'`) must name a scalar field
 * (a JSON map) or the prefix of one of them. A served key backs no
 * sort, and a served prefix is no relation (`relations.allowed`).
 *
 * A declared field type (`types`) must narrow the type of the field
 * its key names (see `isFieldTypeNarrowing`): `uuid` on a `String`
 * passes, `string` on an `Int` throws a `SchemaError`. A field no
 * field type describes (`BigInt`, `Decimal`, `Bytes`, scalar lists, an
 * enum the datamodel does not carry) accepts any declaration, and a
 * `filters.arrays` entry on a `String` accepts `json`. Every mismatch
 * is reported at once.
 *
 * @throws SchemaModelMismatchError carrying every offending key.
 * @throws SchemaError naming every declared type contradicting its
 *         field.
 */
export function assertSchemaMatchesModel<
    RECORD extends ObjectLiteral = ObjectLiteral,
>(
    schema: Schema<RECORD>,
    input: DatamodelInput,
    modelInput: ModelInput,
    options: AssertSchemaMatchesModelOptions = {},
) : void {
    const model = resolveModelName(modelInput);

    const datamodel = normalizeDatamodel(input);
    const target = datamodel.models.find((item) => item.name === model);

    if (!target) {
        throw new AdapterError({
            message: `The model "${model}" is not part of the datamodel.`,
            code: ErrorCode.SCHEMA_UNRESOLVABLE,
        });
    }

    const columns = new Set<string>();
    const relations = new Set<string>();

    for (const field of target.fields) {
        if (field.kind === RELATION_KIND) {
            relations.add(field.name);
        } else {
            columns.add(field.name);
        }
    }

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

        // a wildcard entry admits the keys of a map field or of a
        // served prefix.
        if (isWildcardKey(key)) {
            const prefix = key.substring(0, key.length - 2);

            if (!columns.has(prefix) && !isServedPrefix(prefix)) {
                invalid.add(key);
            }

            return;
        }

        // dotted keys must be headed by a relation; the remainder
        // belongs to the related model's own schema.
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
    // a filters default is a condition tree, not a key list: walk it
    // and validate every leaf field like a filters allow-list entry.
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
    // name that is no scalar field backs no array.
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

    // relation keys resolve against relations only (the allow-list
    // getter folds in every `relations.default` entry): the first
    // (or sole) segment must be a relation field name.
    for (const key of schema.relations.allowed || []) {
        if (!relations.has(headOf(key))) {
            invalid.add(key);
        }
    }

    if (invalid.size > 0) {
        throw new SchemaModelMismatchError({
            schema: schema.name,
            model,
            keys: [...invalid],
        });
    }

    // a declared type may narrow the field's type, never contradict
    // it; a key naming no field (a relation path, a served key, a
    // wildcard entry) and a field no field type describes are not
    // checked.
    // A filters arrays entry is a JSON array held in a `String` field:
    // `json` (the only type core admits there) passes.
    const arrays = schema.filters.arrays || [];
    const mismatches : FieldTypeMismatch[] = [];

    for (const [key, type] of Object.entries(schema.types || {})) {
        const field = target.fields.find((item) => item.name === key);
        const fieldType = field ? deriveModelFieldType(field, datamodel) : undefined;

        if (
            fieldType &&
            !isFieldTypeNarrowing(type, fieldType) &&
            !(type === 'json' && fieldType === 'string' && arrays.includes(key))
        ) {
            mismatches.push({
                key, 
                type, 
                column: fieldType, 
            });
        }
    }

    if (mismatches.length > 0) {
        throw SchemaError.fieldTypeMismatch(mismatches);
    }
}
