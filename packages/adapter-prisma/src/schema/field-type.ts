/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FieldType } from '@rapiq/core';
import type { Datamodel, DatamodelField, DatamodelModel } from '../metadata';

const SCALAR_TYPES : Readonly<Record<string, FieldType>> = {
    String: 'string',
    Int: 'integer',
    BigInt: 'bigint',
    Float: 'number',
    Boolean: 'boolean',
    DateTime: 'date',
    Json: 'json',
};

/**
 * The field type a field's values have, `undefined` for a field no
 * field type describes: a relation, a scalar list, `Decimal` and
 * `Bytes`, and an enum the datamodel does not carry. A `DateTime` is
 * a `date`, a `{ type: 'string', format: 'date' }` when its native type
 * is a calendar day (`@db.Date`); a `String` is a
 * `{ type: 'string', format: 'uuid' }` when its native type
 * (`@db.Uuid`) is visible. A `BigInt` with a visible unsigned native
 * type (`@db.UnsignedBigInt`) has none.
 */
export function deriveModelFieldType(
    field: DatamodelField,
    datamodel: Datamodel,
) : FieldType | undefined {
    if (field.isList) {
        return undefined;
    }

    if (field.kind === 'enum') {
        const item = (datamodel.enums || []).find((entry) => entry.name === field.type);

        if (!item || item.values.length === 0) {
            return undefined;
        }

        return {
            type: 'string',
            enum: item.values.map((value) => value.name) as [string, ...string[]],
        };
    }

    if (field.kind !== 'scalar' || !Object.hasOwn(SCALAR_TYPES, field.type)) {
        return undefined;
    }

    if (field.type === 'String' && field.nativeType && field.nativeType[0] === 'Uuid') {
        return { type: 'string', format: 'uuid' };
    }

    if (field.type === 'DateTime' && field.nativeType && field.nativeType[0] === 'Date') {
        return { type: 'string', format: 'date' };
    }

    // mysql's unsigned 64-bit column holds values past the signed
    // 64-bit range a `bigint` field type admits.
    if (field.type === 'BigInt' && field.nativeType && field.nativeType[0] === 'UnsignedBigInt') {
        return undefined;
    }

    return SCALAR_TYPES[field.type];
}

/**
 * The field types of the model's scalar and enum fields by name. A
 * `filters.arrays` entry (`arrays`) keeps only a `json` type: core
 * admits no other one there, and the JSON array of a `String` field
 * stays untyped.
 */
export function deriveModelFieldTypes(
    model: DatamodelModel,
    datamodel: Datamodel,
    arrays: readonly string[] = [],
) : Record<string, FieldType> {
    const output : Record<string, FieldType> = {};

    for (const field of model.fields) {
        const type = deriveModelFieldType(field, datamodel);

        if (type && (type === 'json' || !arrays.includes(field.name))) {
            output[field.name] = type;
        }
    }

    return output;
}
