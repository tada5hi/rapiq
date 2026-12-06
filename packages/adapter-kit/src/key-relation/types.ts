/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ICondition,
    IKeyResolver,
    MaybeAsync,
    ObjectLiteral,
} from '@rapiq/core';
import type { KeyLoad, KeyLoaded } from '../keys';
import type { KeyValueSelection, KeyValueSourceOptions } from '../key-value';

/**
 * One load of a record read of a backend nesting relations in the
 * records it returns (prisma `include`, drizzle `with`): a to-many
 * relation of the records it is planned for, selected with `args`, for the
 * resolver to mount from, or a `fetch` reading the rows for the
 * references of those records (a remote source). A load with neither
 * reads no rows: its mount works on the records themselves (a key
 * computed from the columns it `requires`).
 */
export type KeyRelationLoad = KeyLoad & {
    /**
     * The relation of those records holding the rows, selected with the
     * records and removed by `hydrate` after mounting.
     */
    relation?: string,
    /**
     * The arguments of `relation` (`{ where }`), or `true` (the default)
     * for every row.
     */
    args?: ObjectLiteral | true,
    /**
     * Read the rows for the distinct references of its records
     * (`reference`, selected for the read and removed after
     * mounting), at once or asynchronously; never called without
     * references. A load reads either a relation or through `fetch`.
     */
    fetch?(referenceIds: unknown[]): MaybeAsync<ObjectLiteral[]>,
};

/**
 * What a hydrate step hands to `IKeyResolver.mount` for one load. The
 * load's `fetch` decides which half applies: without one, the rows of
 * the load's relation read off its records with
 * `recordOf(row)`, the record a row was read off (`referenceOf` answers
 * undefined); with one, the rows it read with `referenceOf(record)`, the
 * reference of a record (the `KeyLoaded` shape of the other adapters;
 * `recordOf` answers undefined). A load reading no rows gets none.
 */
export type KeyRelationLoaded<LOAD extends KeyRelationLoad = KeyRelationLoad> = KeyLoaded<LOAD> & {
    recordOf: (row: ObjectLiteral) => ObjectLiteral | undefined,
};

/**
 * A key resolver of a backend nesting relations.
 */
export type KeyRelationResolver<CONTEXT = any> = IKeyResolver<CONTEXT, any, KeyRelationLoad[], KeyRelationLoaded<any>>;

/**
 * A load of a record read with the resolver it came from and the
 * relation path whose records it mounts onto (`''` for the root).
 */
export type KeyRelationLoadItem<RESOLVER extends KeyRelationResolver = KeyRelationResolver> = {
    resolver: RESOLVER,
    load: KeyRelationLoad,
    path: string,
};

/**
 * Mount the keys a query loads onto the records the backend returned,
 * in place, and remove the relations of rows; a no-op for records it
 * already hydrated. Synchronous unless a load's `fetch` or a resolver's
 * mount answers with a Promise.
 */
export type KeyRelationHydrator = (records: ObjectLiteral[]) => MaybeAsync<void>;

/**
 * What a key-value resolver over a relation of rows renders in.
 */
export type KeyRelationContext<WHERE extends ObjectLiteral = ObjectLiteral> = {
    /**
     * The relation path of the records a key or a load is resolved for
     * (`''` for the root).
     */
    path: string,
    /**
     * The owner (model, table) of the records of a relation path (`''`
     * for the root), undefined for no relation.
     */
    ownerOf(path: string): string | undefined,
    /**
     * Whether `owner` has a field (scalar, column or relation) `name`.
     */
    hasField(owner: string, name: string): boolean,
    /**
     * Whether the field at `path` may hold null; undefined when unknown.
     */
    isNullable(path: string): boolean | undefined,
    /**
     * An operand of the field at `path` as the backend binds it (the
     * instant a date field's operand denotes, say); a value it cannot
     * bind is refused (`KEY_VALUE_INVALID`), never handed to the driver.
     */
    bindValue(path: string, value: unknown): unknown,
    /**
     * Render a server-authored condition on the records of the relation
     * path `base` (the rows of a resolver, say) into a `where`, by the
     * plan rules of a filter and case-sensitively: its fields are fields
     * of those records. `true` or `false` for a condition that always or
     * never holds.
     */
    renderCondition(condition: ICondition, base: string): WHERE | boolean,
};

/**
 * `(name, value)` rows held by a to-many relation of the records of the
 * schema the resolver is registered under, serving keys of those
 * records: either the flat names `keys` (`locale`) or every key below
 * the wildcard `prefix` (`attributes` for `'attributes.*'`). `keyField`,
 * `valueField` and the fields of `condition` (also of the condition an
 * `encode` returns) are fields of the rows.
 */
export type KeyRelationSourceOptions<ROW extends ObjectLiteral = ObjectLiteral> = Omit<KeyValueSourceOptions<ROW>, 'keyColumn' | 'valueColumn'> & {
    /**
     * The to-many relation of the records holding the rows (`settings`).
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
};

/**
 * A load of a key-value resolver over a relation of rows: the relation
 * selected for one selection of names.
 */
export type KeyValueRelationLoad = KeyRelationLoad & {
    relation: string,
    args: ObjectLiteral | true,
    selection: KeyValueSelection,
};
