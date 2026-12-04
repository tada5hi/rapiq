/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ICondition,
    KeyValueSelection,
    KeyValueSource,
    KeyValueSourceRegistry,
    MaybeAsync,
    ObjectLiteral,
} from '@rapiq/core';

/**
 * A key-value side table of a prisma model: `(name, value)` rows held
 * by a to-many relation of the owner model, served as ordinary keys of
 * that model, at the root and at every relation path of a query
 * targeting it.
 *
 * ```typescript
 * const settings : PrismaKeyValueSource = {
 *     model: 'User',
 *     relation: 'settings',
 *     mount: flatKeyValueMount(['locale']),
 *     decode: (row) => row.value,
 *     encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
 * };
 * ```
 */
export type PrismaKeyValueSource<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueSource<ROW> & {
    /**
     * The owner model (`User`): the source serves every scope of a
     * query whose model it is (see `IMetadata.getModel`).
     */
    model: string,
    /**
     * The owner model's to-many relation field holding the rows
     * (`settings`).
     */
    relation: string,
    /**
     * The row field holding the stored name. Default: `name`.
     */
    keyField?: string,
    /**
     * The row field holding the stored value. Default: `value`.
     */
    valueField?: string,
    /**
     * A condition every row of this source satisfies (a partition or a
     * type tag), its fields named as row fields. Server-authored, so it
     * compares case-sensitively.
     */
    condition?: ICondition,
};

/**
 * The key-value sources of an adapter, owner-scoped by model.
 */
export type PrismaKeyValueRegistry = KeyValueSourceRegistry<PrismaKeyValueSource>;

/**
 * The rows of one source to mount onto the entities of a scope.
 */
export type PrismaKeyValueLoad = {
    selection: KeyValueSelection<PrismaKeyValueSource>,
    /**
     * Whether the query itself requests the source relation, so its
     * property stays on the entities after mounting.
     */
    keep: boolean,
    /**
     * The fields of a kept source relation the mount forced into its
     * selection without the query picking them: removed from its rows
     * after mounting.
     */
    strip?: string[],
};

/**
 * Mounts the served names and key-value relations a query loads onto
 * the records `findMany` returned for its arguments, in place: values
 * are decoded onto each entity of a scope (every element of a to-many
 * relation, nothing for a missing relation) and the raw relation
 * property is removed unless the query requests it.
 *
 * Synchronous unless a key-value relation carries an asynchronous key
 * gate (`Relation.keyValueGate`): then the answer is a Promise.
 */
export type PrismaKeyValueHydrate = (records: ObjectLiteral[]) => MaybeAsync<void>;
