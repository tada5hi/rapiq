import type {
    Datamodel,
    DatamodelEnum,
    DatamodelField,
    DatamodelInput,
    DatamodelModel,
    ModelInput,
} from './types';
/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, ErrorCode, isObject } from '@rapiq/core';

function isField(input: unknown) : input is DatamodelField {
    return isObject(input) &&
        typeof input.name === 'string' &&
        typeof input.kind === 'string';
}

function isModel(input: unknown) : input is DatamodelModel {
    return isObject(input) &&
        typeof input.name === 'string' &&
        Array.isArray(input.fields) &&
        input.fields.every(isField);
}

function isEnumValues(input: unknown) : input is { name: string }[] {
    return Array.isArray(input) &&
        input.every((value) => isObject(value) && typeof value.name === 'string');
}

/**
 * The enums of a datamodel: an array of named enums
 * (`Prisma.dmmf.datamodel`) or a record keyed by name (the runtime
 * datamodel); malformed entries are left out.
 */
function normalizeEnums(input: unknown) : DatamodelEnum[] | undefined {
    const output : DatamodelEnum[] = [];

    if (Array.isArray(input)) {
        for (const item of input) {
            if (isObject(item) && typeof item.name === 'string' && isEnumValues(item.values)) {
                output.push({ name: item.name, values: item.values });
            }
        }
    } else if (isObject(input)) {
        for (const [name, item] of Object.entries(input)) {
            if (isObject(item) && isEnumValues(item.values)) {
                output.push({ name, values: item.values });
            }
        }
    } else {
        return undefined;
    }

    return output;
}

/**
 * Edge and wasm builds (`engineType = "client"`) strip the runtime
 * datamodel down to names and kinds: no cardinality, no nullability.
 * Deriving metadata from that would silently degrade every adapter
 * default, so it fails here instead; a hand-written datamodel is the
 * documented escape hatch.
 */
function assertComplete(models: DatamodelModel[]) : void {
    for (const model of models) {
        for (const field of model.fields) {
            if (
                typeof field.isList !== 'boolean' ||
                typeof field.isRequired !== 'boolean'
            ) {
                throw new AdapterError({
                    message: 'The datamodel is pruned (no cardinality or nullability, ' +
                        'e.g. an edge/wasm build); supply a hand-written datamodel instead.',
                    code: ErrorCode.SCHEMA_UNRESOLVABLE,
                });
            }
        }
    }
}

function withEnums(datamodel: Datamodel, input: unknown) : Datamodel {
    const enums = normalizeEnums(input);

    return enums ? { ...datamodel, enums } : datamodel;
}

/**
 * Normalize any {@link DatamodelInput} to the array-shaped datamodel
 * the metadata and schema modules consume.
 */
export function normalizeDatamodel(input: DatamodelInput) : Datamodel {
    if (isObject(input)) {
        const source = input as Record<string, any>;

        // a client instance carries the runtime datamodel: through the
        // public `$datamodel` reflection surface where a client ships
        // it (prisma/prisma#29792), through the private internal
        // otherwise
        if (source.$datamodel) {
            return normalizeDatamodel(source.$datamodel as object);
        }

        if (source._runtimeDataModel) {
            return normalizeDatamodel(source._runtimeDataModel as object);
        }

        // a malformed model (no name, no fields array, junk entries)
        // falls through to the typed throw below instead of surfacing
        // a raw TypeError from the completeness walk
        const matchesModels = Array.isArray(source.models) && source.models.every(isModel);

        if (matchesModels) {
            const models = source.models as DatamodelModel[];

            assertComplete(models);

            return withEnums({ models }, source.enums);
        }

        // the runtime datamodel keys models by name and strips it
        // from the entries; an array that failed the shape guard above
        // must not leak in here (its indices would become model names),
        // which isObject rules out
        if (isObject(source.models)) {
            const models : DatamodelModel[] = [];

            for (const [name, model] of Object.entries(source.models as Record<string, any>)) {
                if (!model || !Array.isArray(model.fields)) {
                    continue;
                }

                models.push({
                    name,
                    fields: model.fields.filter(isField),
                    ...(isObject(model.primaryKey) && Array.isArray(model.primaryKey.fields) ?
                        { primaryKey: { fields: model.primaryKey.fields } } :
                        {}),
                });
            }

            if (models.length > 0) {
                assertComplete(models);

                return withEnums({ models }, source.enums);
            }
        }
    }

    throw new AdapterError({
        message: 'The datamodel could not be resolved: expected a datamodel, ' +
            'a runtime datamodel or a prisma client instance.',
        code: ErrorCode.SCHEMA_UNRESOLVABLE,
    });
}

/**
 * Resolve a {@link ModelInput} to the model name: a string passes
 * through, a delegate answers through its runtime `$name` marker or,
 * failing that, the `modelName` of its public field references.
 */
export function resolveModelName(input: ModelInput) : string {
    if (typeof input === 'string') {
        return input;
    }

    if (isObject(input)) {
        const source = input as Record<string, any>;

        if (typeof source.$name === 'string') {
            return source.$name;
        }

        if (isObject(source.fields)) {
            for (const field of Object.values(source.fields as Record<string, any>)) {
                if (field && typeof field.modelName === 'string') {
                    return field.modelName;
                }
            }
        }

        if (typeof source.name === 'string') {
            return source.name;
        }
    }

    throw new AdapterError({
        message: 'The model could not be resolved: expected a model name or a model delegate.',
        code: ErrorCode.SCHEMA_UNRESOLVABLE,
    });
}

/**
 * The client a model delegate belongs to (`prisma.user` back to
 * `prisma`), through the runtime `$parent` backref.
 */
export function resolveDelegateClient(input: ModelInput) : object | undefined {
    if (isObject(input) && isObject((input as Record<string, any>).$parent)) {
        return (input as Record<string, any>).$parent;
    }

    return undefined;
}
