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
import { SchemaModelMismatchError } from '../errors';
import type { DatamodelInput, ModelInput } from '../metadata';
import { normalizeDatamodel, resolveModelName } from '../metadata';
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
 * Pass `keyResolvers` to accept the keys the key relation resolvers of
 * the model serve: undotted names of `keys`, `<prefix>.<key>` of a
 * prefix, and in `fields` the prefix itself (a whole-prefix read). A
 * wildcard entry (`'attributes.*'`) must name a scalar field
 * (a JSON map) or the prefix of one of them. A served key backs no
 * sort. A key-value relation (`relations.keyValue`) must be the prefix
 * of one of them.
 *
 * @throws SchemaModelMismatchError carrying every offending key.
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

    const target = normalizeDatamodel(input).models.find((item) => item.name === model);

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

    // a resolver of another model serves that model, not this one.
    const served = createServedKeys((options.keyResolvers || [])
        .filter(isKeyRelationResolver)
        .filter((resolver) => resolver.owner === model)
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
    // (or sole) segment must be a relation field name. A served prefix
    // is read whole by an include and has no relation below it.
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
    // one without such a resolver can never be served.
    for (const key of schema.relations.keyValue || []) {
        if (!isServedPrefix(key)) {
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
}
