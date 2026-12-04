/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

export type Parameter = 'fields' | 'filters' | 'relations';

/**
 * Plain-data description of one schema of a generated graph: what the
 * registry builder declares and what the oracle reads.
 */
export type SchemaModel = {
    name: string,
    /** scalar columns, always including 'id' */
    columns: string[],
    /** relation name -> target schema name (schemaMapping) */
    relations: Record<string, string>,
    /** relations.keyValue (root schema only) */
    keyValue: string[],
    strict: boolean,
    /** the fields hook is a validateMany instead of a validate */
    batched: boolean,
    allowed: Record<'fields' | 'filters', string[] | undefined>,
    fieldsDefault: string[] | undefined,
    relationsAllowed: string[] | undefined,
    relationsDefault: string[] | undefined,
    filtersRelations: string[] | undefined,
    /** filters.arrays */
    arrays: string[] | undefined,
    /** alias -> target (may chain, may be dotted) */
    mapping: Record<'fields' | 'filters', Record<string, string>>,
    /** names the parameter's hook rejects; [] = no hook */
    deny: Record<Parameter, string[]>,
};

export type GraphModel = {
    root: string,
    schemas: Record<string, SchemaModel>,
};

export function rootOf(model: GraphModel) : SchemaModel {
    return model.schemas[model.root] as SchemaModel;
}

/**
 * The schema a relation path binds through the declared relations,
 * ignoring every gate; undefined when a segment is no declared relation.
 */
export function schemaAt(model: GraphModel, path: string[]) : SchemaModel | undefined {
    let schema : SchemaModel | undefined = rootOf(model);

    for (const segment of path) {
        const target : string | undefined = schema && Object.hasOwn(schema.relations, segment) ? schema.relations[segment] : undefined;

        schema = target ? model.schemas[target] : undefined;
    }

    return schema;
}
