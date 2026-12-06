/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoadRequest, ObjectLiteral, ScopedKey } from '@rapiq/core';
import { applyQueryAsync, keyRowsResolver } from '@rapiq/adapter-memory';
import type { CustomKeyLoaded, CustomKeyResolverCase, CustomKeyServing } from './custom-key-resolvers';
import {
    REVISION,
    buildCustomKeyResolverQuery,
    buildCustomKeyResolverRecords,
    contactOf,
    customKeyResolverPaths,
    handleOf,
    humidityOf,
    projectCustomKeyRecords,
    readCustomKeyName,
    selectCustomKeyReads,
    temperatureOf,
    writeCustomKeys,
} from './custom-key-resolvers';
import { keyResolverParityData, keyResolverParitySettingsCondition } from './key-resolver-parity';

/**
 * The projection matrix: every projection shape a record read takes,
 * crossed with every kind of key load, run by each adapter's engine over
 * the rows of the custom key resolver suite (`user_settings` included)
 * and compared with `@rapiq/adapter-memory` over the same records
 * ({@link runMatrixOracle}). The comparison is exact, so a cell asserts the
 * values and that no column selected only for a load (a reference, a
 * required column, a primary key) survives. A cell an adapter cannot
 * express is skipped with its reason ({@link MatrixSkip}).
 *
 * The kinds:
 *
 * - `computed`: `contact` computed from `email`, which the load requires.
 * - `read-less`: `revision`, the same on every record: its load reads no
 *   rows and requires nothing.
 * - `remote`: `temperature`, fetched for the references `id`.
 * - `remote-two`: `handle`, fetched for the references `(realm_id,
 *   email)`, one object per distinct combination; the mount finds a
 *   record's value by that very object.
 * - `remote-prefix`: `weather.*`, a map fetched for the references `id`.
 * - `key-value`: `locale` and `theme`, the adapter's built-in key-value
 *   resolver over `user_settings` rows (supplied by each suite).
 */
export type MatrixKindId = 'computed' | 'read-less' | 'remote' | 'remote-two' | 'remote-prefix' | 'key-value';

export type MatrixKind = {
    id: MatrixKindId,
    /**
     * The key a shape requests.
     */
    key: string,
    /**
     * The fieldset of the exclusion shape.
     */
    exclusion: string[],
};

export const matrixKinds : MatrixKind[] = [
    {
        id: 'computed', 
        key: 'contact', 
        exclusion: ['-contact'], 
    },
    {
        id: 'read-less', 
        key: 'revision', 
        exclusion: ['-revision'], 
    },
    {
        id: 'remote', 
        key: 'temperature', 
        exclusion: ['-temperature'], 
    },
    {
        id: 'remote-two', 
        key: 'handle', 
        exclusion: ['-handle'], 
    },
    // a whole-prefix read minus a key of it: the prefix alone narrows the root.
    {
        id: 'remote-prefix', 
        key: 'weather', 
        exclusion: ['weather', '-weather.temperature'], 
    },
    // the closed set minus one name: the other still loads.
    {
        id: 'key-value', 
        key: 'locale', 
        exclusion: ['-locale'], 
    },
];

export type MatrixShapeId = 'none' | 'key' | 'column-and-key' | 'exclusion' | 'whole-relation' |
'narrowed-include' | 'relation-key' | 'include' | 'base';

export type MatrixShape = {
    id: MatrixShapeId,
    label: string,
    root: CustomKeyResolverCase['root'],
    input: (kind: MatrixKind) => CustomKeyResolverCase['input'],
};

export const matrixShapes : MatrixShape[] = [
    {
        id: 'none',
        label: 'no fieldset',
        root: 'users',
        input: () => ({}),
    },
    {
        id: 'key',
        label: 'a fieldset narrowed to the key',
        root: 'users',
        input: (kind) => ({ fields: [kind.key] }),
    },
    {
        id: 'column-and-key',
        label: 'a fieldset narrowed to a column a load may read and the key',
        root: 'users',
        input: (kind) => ({ fields: ['email', kind.key] }),
    },
    {
        id: 'exclusion',
        label: 'an exclusion',
        root: 'users',
        input: (kind) => ({ fields: kind.exclusion }),
    },
    {
        id: 'whole-relation',
        label: 'a relation picked whole and a key of it',
        root: 'items',
        input: (kind) => ({ fields: ['id', 'user', `user.${kind.key}`] }),
    },
    {
        id: 'narrowed-include',
        label: 'an include narrowed to a key of it',
        root: 'items',
        input: (kind) => ({ relations: ['user'], fields: ['id', `user.${kind.key}`] }),
    },
    {
        id: 'relation-key',
        label: 'a key of a relation without an include',
        root: 'items',
        input: (kind) => ({ fields: ['id', `user.${kind.key}`] }),
    },
    {
        id: 'include',
        label: 'an include without a fieldset',
        root: 'items',
        input: () => ({ relations: ['user'] }),
    },
    {
        id: 'base',
        label: 'no fieldset, the caller narrowing the root to `id`',
        root: 'users',
        input: () => ({}),
    },
];

/**
 * The columns the caller's own selection of the `base` shape keeps.
 */
export const MATRIX_BASE_COLUMNS = ['id'];

/**
 * A cell an adapter cannot express, and why.
 */
export type MatrixSkip = {
    shape?: MatrixShapeId,
    kind?: MatrixKindId,
    reason: string,
};

/**
 * The cells of an adapter: every shape with every kind, each with the
 * reason it is skipped, if it is.
 */
export function buildMatrixCells(skips: MatrixSkip[]) : {
    name: string,
    shape: MatrixShape,
    kind: MatrixKind,
    skip?: string,
}[] {
    const output = [];

    for (const shape of matrixShapes) {
        for (const kind of matrixKinds) {
            const skip = skips.find((item) => (!item.shape || item.shape === shape.id) &&
                (!item.kind || item.kind === kind.id));

            output.push({
                name: `${shape.id} x ${kind.id}`,
                shape,
                kind,
                ...(skip ? { skip: skip.reason } : {}),
            });
        }
    }

    return output;
}

// -----------------------------------------------------------

type MatrixLoad = {
    scope: string,
    names: string[],
    reference?: string | string[],
    requires?: string[],
    fetch?(referenceIds: unknown[]): Promise<ObjectLiteral[]>,
};

/**
 * A key resolver of one kind, written against the seam alone: it serves
 * `serving` on the relation `paths` of a query root, plans one load per
 * scope by the shared rules (a closed set without a fieldset, never a
 * prefix there) with the members `load` adds, and mounts the values
 * `valuesOf` reads for an entity. It uses no context and fits every
 * adapter.
 */
export class MatrixKeys {
    constructor(
        readonly serving: CustomKeyServing,
        readonly paths: string[],
        readonly load: Omit<MatrixLoad, 'scope' | 'names'>,
        readonly valuesOf: (entity: ObjectLiteral, loaded: CustomKeyLoaded) => ObjectLiteral | undefined,
    ) {}

    has(key: ScopedKey) : boolean {
        return this.paths.includes(key.scope) && !!readCustomKeyName(this.serving, key.name);
    }

    planLoads(request: KeyLoadRequest) : MatrixLoad[] {
        return selectCustomKeyReads(request, this.serving, (scope) => this.paths.includes(scope))
            .map((read) => ({
                ...this.load, 
                scope: read.scope, 
                names: read.names, 
            }));
    }

    mount(entities: ObjectLiteral[], loaded: CustomKeyLoaded) : void {
        for (const entity of entities) {
            writeCustomKeys(entity, this.serving, loaded.load.names || [], this.valuesOf(entity, loaded));
        }
    }
}

/**
 * The value of a reference row by the very reference object a record
 * answers.
 */
function readFetched(entity: ObjectLiteral, { rows, referenceOf }: CustomKeyLoaded) : ObjectLiteral | undefined {
    const reference = referenceOf(entity);

    return rows.find((row) => row.reference === reference);
}

/**
 * The resolver of a kind for the relation `paths` of a query root, and
 * the references of every read (one sorted list of strings per call);
 * undefined for the `key-value` kind, whose resolver each suite builds
 * with its adapter's factory.
 */
export function createMatrixResolver(kind: MatrixKindId, paths: string[]) : {
    resolver: MatrixKeys,
    calls: string[][],
} | undefined {
    const calls : string[][] = [];
    const fetchFor = (read: (reference: unknown) => ObjectLiteral) => async (references: unknown[]) => {
        calls.push(references.map((reference) => JSON.stringify(read(reference).key)).sort());

        return references.map((reference) => ({ ...read(reference).row, reference }));
    };
    const byId = (reference: unknown) => {
        const id = Number(reference);

        return {
            key: id,
            row: { temperature: temperatureOf(id), humidity: humidityOf(id) },
        };
    };

    switch (kind) {
        case 'computed':
            return {
                calls,
                resolver: new MatrixKeys(
                    { names: ['contact'] },
                    paths,
                    { requires: ['email'] },
                    (entity) => ({ contact: contactOf(entity.email) }),
                ),
            };
        case 'read-less':
            return {
                calls,
                resolver: new MatrixKeys({ names: ['revision'] }, paths, {}, () => ({ revision: REVISION })),
            };
        case 'remote':
            return {
                calls,
                resolver: new MatrixKeys(
                    { names: ['temperature'] },
                    paths,
                    { reference: 'id', fetch: fetchFor(byId) },
                    readFetched,
                ),
            };
        case 'remote-prefix':
            return {
                calls,
                resolver: new MatrixKeys(
                    { names: ['temperature', 'humidity'], prefix: 'weather' },
                    paths,
                    { reference: 'id', fetch: fetchFor(byId) },
                    readFetched,
                ),
            };
        case 'remote-two':
            return {
                calls,
                resolver: new MatrixKeys(
                    { names: ['handle'] },
                    paths,
                    {
                        reference: ['realm_id', 'email'],
                        fetch: fetchFor((reference) => {
                            const { realm_id: realmId, email } = reference as ObjectLiteral;

                            return {
                                key: [Number(realmId), email],
                                row: { handle: handleOf(realmId, email) },
                            };
                        }),
                    },
                    readFetched,
                ),
            };
        default:
            return undefined;
    }
}

/**
 * Keep the columns the caller's selection of the `base` shape selects,
 * and every served key, on records of the oracle.
 */
export function narrowToBase(records: ObjectLiteral[]) : ObjectLiteral[] {
    const columns = ['id', 'email', 'realm_id'];

    return records.map((record) => Object.fromEntries(Object.entries(record)
        .filter(([key]) => !columns.includes(key) || MATRIX_BASE_COLUMNS.includes(key))));
}

/**
 * The options of the built-in key-value resolver of the `key-value` kind:
 * the flat names `locale` and `theme` of the `user_settings` rows whose
 * `kind` is `setting`, hanging off `user_id`.
 */
export const matrixSettings = {
    keys: ['locale', 'theme'],
    condition: keyResolverParitySettingsCondition,
};

/**
 * What `@rapiq/adapter-memory` answers for a cell, in the shape the
 * engines are compared in (`projectCustomKeyRecords`), and the references
 * of every read of a remote kind.
 */
export async function runMatrixOracle(shape: MatrixShape, kind: MatrixKind) : Promise<{
    records: ObjectLiteral[],
    calls: string[][],
}> {
    const paths = customKeyResolverPaths[shape.root];
    const created = createMatrixResolver(kind.id, paths);
    const resolver = created ? created.resolver : keyRowsResolver({
        ...matrixSettings,
        rows: keyResolverParityData.user_settings,
        foreignKey: 'user_id',
        paths,
    });
    const output = await applyQueryAsync(
        buildCustomKeyResolverQuery(shape.input(kind)),
        buildCustomKeyResolverRecords(shape.root),
        { keyResolvers: [resolver] },
    );
    const records = projectCustomKeyRecords(output.data, shape.root);

    return {
        records: shape.id === 'base' ? narrowToBase(records) : records,
        calls: created ? created.calls : [],
    };
}
