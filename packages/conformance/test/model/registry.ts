/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { IFilter } from '@rapiq/core';
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import type { GraphModel, Parameter, SchemaModel } from './types';

function fieldsHook(schema: SchemaModel) {
    const deny = schema.deny.fields;

    if (deny.length === 0) {
        return {};
    }

    if (schema.batched) {
        return { validateMany: (names: string[]) => Object.fromEntries(names.map((name) => [name, !deny.includes(name)])) };
    }

    return { validate: (name: string) => !deny.includes(name) };
}

/** A registry declaring every schema of `model`, each hook rejecting its `deny` names. */
export function buildRegistry(model: GraphModel) : SchemaRegistry {
    const registry = new SchemaRegistry();

    for (const schema of Object.values(model.schemas)) {
        const { deny } = schema;

        registry.add(defineSchema({
            name: schema.name,
            strict: schema.strict,
            schemaMapping: { ...schema.relations },
            fields: {
                allowed: schema.allowed.fields,
                default: schema.fieldsDefault,
                mapping: schema.mapping.fields,
                ...fieldsHook(schema),
            },
            filters: {
                allowed: schema.allowed.filters,
                relations: schema.filtersRelations,
                arrays: schema.arrays,
                mapping: schema.mapping.filters,
                validate: deny.filters.length > 0 ?
                    (leaf: IFilter) => (deny.filters.includes(leaf.field) ? undefined : leaf) :
                    undefined,
            },
            relations: {
                allowed: schema.relationsAllowed,
                default: schema.relationsDefault,
                keyValue: schema.keyValue.length > 0 ? schema.keyValue : undefined,
                validate: deny.relations.length > 0 ? (name: string) => !deny.relations.includes(name) : undefined,
            },
        }));
    }

    return registry;
}

/** `model` with the hooks of `parameters` removed. */
export function withoutHooks(model: GraphModel, parameters: Parameter[]) : GraphModel {
    const schemas = Object.fromEntries(Object.entries(model.schemas).map(([name, schema]) => [name, {
        ...schema,
        deny: { ...schema.deny, ...Object.fromEntries(parameters.map((parameter) => [parameter, []])) },
    }]));

    return { ...model, schemas };
}
