/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import { applyQueryAsync, keyRowsResolver } from '@rapiq/adapter-memory';
import type { CustomKeyLoaded, CustomKeyResolverCase } from './custom-key-resolvers';
import {
    REVISION,
    SeamKeys,
    buildCustomKeyResolverQuery,
    buildCustomKeyResolverRecords,
    contactOf,
    customKeyResolverPaths,
    handleOf,
    humidityOf,
    projectCustomKeyRecords,
    temperatureOf,
} from './custom-key-resolvers';
import { keyResolverParityData, keyResolverParitySettingsCondition } from './key-resolver-parity';

/**
 * The projection matrix: every projection shape a record read takes,
 * crossed with every kind of key load, run by each adapter's engine over
 * the rows of the custom key resolver suite (`user_settings` included)
 * and compared with `@rapiq/adapter-memory` over the same records
 * ({@link describeMatrix}). The comparison is exact, so a cell asserts the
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
     * The names a read without a fieldset loads: every flat name the
     * kind serves, never a prefix.
     */
    closed: string[],
    /**
     * The fieldset of the exclusion shape.
     */
    exclusion: string[],
};

export const matrixKinds : MatrixKind[] = [
    {
        id: 'computed',
        key: 'contact',
        closed: ['contact'],
        exclusion: ['-contact'],
    },
    {
        id: 'read-less',
        key: 'revision',
        closed: ['revision'],
        exclusion: ['-revision'],
    },
    {
        id: 'remote',
        key: 'temperature',
        closed: ['temperature'],
        exclusion: ['-temperature'],
    },
    {
        id: 'remote-two',
        key: 'handle',
        closed: ['handle'],
        exclusion: ['-handle'],
    },
    // a whole-prefix read minus a key of it: the prefix alone narrows the root.
    {
        id: 'remote-prefix',
        key: 'weather',
        closed: [],
        exclusion: ['weather', '-weather.temperature'],
    },
    // the closed set minus one name: the other still loads.
    {
        id: 'key-value',
        key: 'locale',
        closed: ['locale', 'theme'],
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
    /**
     * The input `@rapiq/adapter-memory` answers the shape with, when the
     * engines read it otherwise (through a caller's own selection).
     */
    oracle?: (kind: MatrixKind) => CustomKeyResolverCase['input'],
};

/**
 * The columns the caller's own selection of the `base` shape keeps.
 */
export const MATRIX_BASE_COLUMNS = ['id'];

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
        // the caller's columns, and what a read without a fieldset loads.
        oracle: (kind) => ({ fields: [...MATRIX_BASE_COLUMNS, ...kind.closed] }),
    },
];

/**
 * A cell an adapter cannot express, and why.
 */
export type MatrixSkip = {
    shape?: MatrixShapeId,
    kind?: MatrixKindId,
    reason: string,
};

/**
 * Whether a cell reads no key of its kind: a read without a fieldset of
 * a kind loading nothing there (a prefix), or a fieldset excluding every
 * name such a read loads.
 */
function readsNoKey(shape: MatrixShape, kind: MatrixKind) : boolean {
    const fields = shape.input(kind).fields || [];

    return fields.every((name) => name.startsWith('-')) &&
        kind.closed.every((name) => fields.includes(`-${name}`));
}

/**
 * The cells of an adapter: every shape with every kind, each with the
 * reason it is skipped, if it is. A cell reading no key of its kind is
 * generated only when its fieldset names the kind (an exclusion: nothing
 * loads, nothing leaks); without a fieldset it would assert nothing about
 * the kind.
 */
function buildMatrixCells(skips: MatrixSkip[]) : {
    name: string,
    shape: MatrixShape,
    kind: MatrixKind,
    skip?: string,
}[] {
    const output = [];

    for (const shape of matrixShapes) {
        for (const kind of matrixKinds) {
            const idle = readsNoKey(shape, kind);

            if (idle && (shape.input(kind).fields || []).length === 0) {
                continue;
            }

            const skip = skips.find((item) => (!item.shape || item.shape === shape.id) &&
                (!item.kind || item.kind === kind.id));

            output.push({
                name: `${shape.id} x ${kind.id}${idle ? ' (nothing loads, nothing leaks)' : ''}`,
                shape,
                kind,
                ...(skip ? { skip: skip.reason } : {}),
            });
        }
    }

    return output;
}

// -----------------------------------------------------------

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
    resolver: SeamKeys,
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
                resolver: new SeamKeys(
                    { names: ['contact'] },
                    paths,
                    { requires: ['email'] },
                    (entity) => ({ contact: contactOf(entity.email) }),
                ),
            };
        case 'read-less':
            return {
                calls,
                resolver: new SeamKeys({ names: ['revision'] }, paths, {}, () => ({ revision: REVISION })),
            };
        case 'remote':
            return {
                calls,
                resolver: new SeamKeys(
                    { names: ['temperature'] },
                    paths,
                    { reference: 'id', fetch: fetchFor(byId) },
                    readFetched,
                ),
            };
        case 'remote-prefix':
            return {
                calls,
                resolver: new SeamKeys(
                    { names: ['temperature', 'humidity'], prefix: 'weather' },
                    paths,
                    { reference: 'id', fetch: fetchFor(byId) },
                    readFetched,
                ),
            };
        case 'remote-two':
            return {
                calls,
                resolver: new SeamKeys(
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
async function runMatrixOracle(shape: MatrixShape, kind: MatrixKind) : Promise<MatrixResult> {
    const paths = customKeyResolverPaths[shape.root];
    const created = createMatrixResolver(kind.id, paths);
    const resolver = created ? created.resolver : keyRowsResolver({
        ...matrixSettings,
        rows: keyResolverParityData.user_settings,
        foreignKey: 'user_id',
        paths,
    });
    const input = shape.oracle ? shape.oracle(kind) : shape.input(kind);
    const output = await applyQueryAsync(
        buildCustomKeyResolverQuery(input),
        buildCustomKeyResolverRecords(shape.root),
        { keyResolvers: [resolver] },
    );

    return {
        records: projectCustomKeyRecords(output.data, shape.root),
        calls: created ? created.calls : [],
    };
}

/**
 * The records an engine answers for a cell, projected by
 * `projectCustomKeyRecords`, and the references of every read.
 */
export type MatrixResult = {
    records: ObjectLiteral[],
    calls: string[][],
};

/**
 * The projection matrix of an adapter: a test per cell comparing what
 * its engine answers with {@link runMatrixOracle}, exactly, and a skipped
 * test per cell `skips` names, with its reason. `run` reads a cell with
 * the kind's resolver, or with the adapter's own key-value resolver for
 * the `key-value` kind (`resolver` undefined), and answers the records
 * projected by `projectCustomKeyRecords`.
 */
export function describeMatrix(
    run: (shape: MatrixShape, kind: MatrixKind, resolver: SeamKeys | undefined) => Promise<ObjectLiteral[]>,
    skips: MatrixSkip[] = [],
) : void {
    describe('projection matrix', () => {
        const cells = buildMatrixCells(skips);

        it.each(cells.filter((cell) => !cell.skip).map((cell) => [cell.name, cell] as const))('%s', async (_name, { shape, kind }) => {
            const created = createMatrixResolver(kind.id, customKeyResolverPaths[shape.root]);
            const records = await run(shape, kind, created ? created.resolver : undefined);

            expect({ records, calls: created ? created.calls : [] }).toEqual(await runMatrixOracle(shape, kind));
        });

        it.skip.each(cells.filter((cell) => cell.skip).map((cell) => [cell.name, cell.skip] as const))('%s (skipped: %s)', () => undefined);
    });
}
