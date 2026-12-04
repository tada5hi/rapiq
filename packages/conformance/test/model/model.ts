/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { IFilter, KeyValidationVerdictRecord } from '@rapiq/core';
import { SchemaRegistry, defineSchema } from '@rapiq/core';

export type Parameter = 'fields' | 'filters' | 'sorts' | 'relations';

/**
 * Plain-data description of one schema of a generated graph. It is the
 * source of truth both the registry builder and the policy oracle read,
 * so every field mirrors one declaration of {@link buildRegistry}.
 */
export type SchemaModel = {
    /** 's0'..'s3' */
    name: string,
    /** scalar columns, from a fixed pool, always including 'id' */
    columns: string[],
    /** relation name -> target schema name (schemaMapping) */
    relations: Record<string, string>,
    /** relations.keyValue (root schema only) */
    keyValue: string[],
    strict: boolean,
    /** fields hook as validateMany instead of validate */
    batched: boolean,
    allowed: Record<'fields' | 'filters' | 'sorts', string[] | undefined>,
    /** fields.default (own columns) */
    fieldsDefault: string[] | undefined,
    relationsAllowed: string[] | undefined,
    relationsDefault: string[] | undefined,
    filtersRelations: string[] | undefined,
    /** filters.arrays (columns only) */
    arrays: string[] | undefined,
    /** alias -> target (may chain, may be dotted) */
    mapping: Record<Parameter, Record<string, string>>,
    /** names the hook rejects; [] = no hook */
    deny: Record<Parameter, string[]>,
};

export type GraphModel = {
    root: string,
    schemas: Record<string, SchemaModel>,
};

function buildKeyValidator(deny: string[]) {
    if (deny.length === 0) {
        return undefined;
    }

    return (name: string) => !deny.includes(name);
}

function buildFieldsHooks(model: SchemaModel) {
    const { fields: deny } = model.deny;

    if (deny.length === 0) {
        return {};
    }

    if (model.batched) {
        return {
            validateMany: (names: string[]) => {
                const output : KeyValidationVerdictRecord = {};

                for (const name of names) {
                    output[name] = !deny.includes(name);
                }

                return output;
            },
        };
    }

    return { validate: buildKeyValidator(deny) };
}

function buildFiltersValidator(deny: string[]) {
    if (deny.length === 0) {
        return undefined;
    }

    return (leaf: IFilter) => (deny.includes(leaf.field) ? undefined : leaf);
}

export function buildRegistry(model: GraphModel) : SchemaRegistry {
    const registry = new SchemaRegistry();

    for (const schema of Object.values(model.schemas)) {
        registry.add(defineSchema({
            name: schema.name,
            strict: schema.strict,
            schemaMapping: { ...schema.relations },
            fields: {
                allowed: schema.allowed.fields,
                default: schema.fieldsDefault,
                mapping: schema.mapping.fields,
                ...buildFieldsHooks(schema),
            },
            filters: {
                allowed: schema.allowed.filters,
                relations: schema.filtersRelations,
                arrays: schema.arrays,
                mapping: schema.mapping.filters,
                validate: buildFiltersValidator(schema.deny.filters),
            },
            sorts: {
                allowed: schema.allowed.sorts,
                mapping: schema.mapping.sorts,
                validate: buildKeyValidator(schema.deny.sorts),
            },
            relations: {
                allowed: schema.relationsAllowed,
                default: schema.relationsDefault,
                keyValue: schema.keyValue.length > 0 ? schema.keyValue : undefined,
                mapping: schema.mapping.relations,
                validate: buildKeyValidator(schema.deny.relations),
            },
        }));
    }

    return registry;
}
