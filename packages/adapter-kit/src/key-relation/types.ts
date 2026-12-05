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
import type { KeyValueSelection, KeyValueSourceOptions } from '../key-value';

/**
 * One load of a record read of a backend nesting relations in the
 * records it returns (prisma `include`, drizzle `with`): a to-many
 * relation of the records of `scope`, selected with `args`, for the
 * resolver to mount from.
 */
export type KeyRelationLoad = {
    /**
     * The relation path whose records the values mount onto (`''` for
     * the root).
     */
    scope: string,
    /**
     * The relation of those records holding the rows.
     */
    relation: string,
    /**
     * Its arguments (`{ where }`), or `true` for every row.
     */
    args: ObjectLiteral | true,
};

/**
 * What a hydrate step hands to `IKeyResolver.mount` for one load: the
 * rows are read off the records themselves (`record[load.relation]`).
 */
export type KeyRelationLoaded<LOAD extends KeyRelationLoad = KeyRelationLoad> = {
    load: LOAD,
};

/**
 * A key resolver of a backend nesting relations.
 */
export type KeyRelationResolver<CONTEXT = any> = IKeyResolver<CONTEXT, any, KeyRelationLoad[], KeyRelationLoaded<any>>;

/**
 * A load of a record read with the resolver it came from.
 */
export type KeyRelationLoadItem<RESOLVER extends KeyRelationResolver = KeyRelationResolver> = {
    resolver: RESOLVER,
    load: KeyRelationLoad,
};

/**
 * Mount the keys a query loads onto the records the backend returned,
 * in place, and remove the relations of rows; a no-op for records it
 * already hydrated. Synchronous unless a resolver's mount answers with a
 * Promise.
 */
export type KeyRelationHydrator = (records: ObjectLiteral[]) => MaybeAsync<void>;

/**
 * What a key-value resolver over a relation of rows renders in.
 */
export type KeyRelationContext<WHERE extends ObjectLiteral = ObjectLiteral> = {
    /**
     * The owner (model, table) of the records of a relation path (`''`
     * for the root), undefined for no relation.
     */
    ownerOf(scope: string): string | undefined,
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
 * `(name, value)` rows held by a to-many relation of an owner serving
 * keys of that owner: either the flat names `keys` (`locale`) or every
 * key below the wildcard `prefix` (`attributes` for `'attributes.*'`).
 * `keyField`, `valueField` and the fields of `condition` (also of the
 * condition an `encode` returns) are fields of the rows.
 */
export type KeyRelationSourceOptions<ROW extends ObjectLiteral = ObjectLiteral> = Omit<KeyValueSourceOptions<ROW>, 'keyColumn' | 'valueColumn'> & {
    /**
     * The owner of the rows (a model, a table): the keys are served on
     * every record of it a query reaches.
     */
    owner: string,
    /**
     * The to-many relation of the owner holding the rows (`settings`).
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
    selection: KeyValueSelection,
};
