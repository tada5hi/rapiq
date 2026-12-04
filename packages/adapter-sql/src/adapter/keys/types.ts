/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoad, KeyLoaded } from '@rapiq/adapter-kit';
import type {
    IKeyResolver,
    KeyRead,
    KeyValueGate,
    MaybeAsync,
    ObjectLiteral,
} from '@rapiq/core';
import type { FiltersBaseAdapter } from '../filters';

/**
 * What a key resolver of `@rapiq/adapter-sql` renders and loads in.
 */
export type SqlKeyContext = {
    /**
     * The filters adapter the key is read in: a filter leaf renders into
     * it, continuing its placeholders, against its root alias and its
     * relation joins.
     */
    filters: FiltersBaseAdapter,
    /**
     * Escape an identifier of the dialect.
     */
    escapeField: (input: string) => string,
    /**
     * A fresh filters adapter of the dialect without a root alias,
     * numbering its placeholders from 1: the statement of a load renders
     * its row restriction into it.
     */
    createFilters: () => FiltersBaseAdapter,
};

/**
 * The fragment a filter leaf on a claimed key becomes: a condition and
 * its parameters, in the placeholder numbering of the context's filters
 * adapter.
 */
export type SqlKeyFragment = [string, unknown[]];

/**
 * One batched load a record read needs from a resolver: the generic
 * load shape (`scope`, `parentKey`) and the statement reading its rows.
 */
export type SqlKeyLoad = KeyLoad & {
    /**
     * The stored names to load; undefined loads every one.
     */
    names: string[] | undefined,
    /**
     * The statement reading the rows of the parent ids.
     */
    build(parentIds: unknown[]): { sql: string, params: unknown[] },
};

/**
 * A key resolver of `@rapiq/adapter-sql`.
 */
export type SqlKeyResolver = IKeyResolver<SqlKeyContext, SqlKeyFragment, SqlKeyLoad[], KeyLoaded<SqlKeyLoad>>;

/**
 * One follow-up read for a page of records (`SqlFragments.loads`). The
 * caller runs `build(parentIds(records))` with the fetched root records
 * and hands the rows to `merge(records, rows)`.
 *
 * For a load of a joined relation (`scope` not `''`), the caller
 * assembles the root records with each related record nested under its
 * relation property name (`{ id, user: { id, ... } }`, an array for a
 * to-many relation, `null` or absent for a missing one), as an ORM
 * hydrates them. The relation's parent key, appended to `columns` when
 * the relation's selection was narrowed, lives on the nested record.
 */
export type SqlLoadStatement = {
    /**
     * The relation path whose records the values mount onto (`''` for
     * the root).
     */
    scope: string,
    /**
     * The stored names to load; undefined loads every one.
     */
    names: string[] | undefined,
    /**
     * The distinct parent ids of the scope's records reached from the
     * root `records` (null and undefined skipped).
     */
    parentIds(records: ObjectLiteral[]): unknown[],
    build(parentIds: unknown[]): { sql: string, params: unknown[] },
    /**
     * Mount the rows onto the scope's records reached from the root
     * `records`. The last merge of an execute()'s loads, in whatever
     * order they run, drops the parent keys the adapter appended to the
     * selection only for the loads; until then the records keep them for
     * the next `build`. A whole read of a key-value relation first runs
     * the loaded names through the relation's deferred check
     * (`Relation.keyValueGate`): the merge answers with a Promise when
     * that check does, and must be awaited before the records are read.
     */
    merge(records: ObjectLiteral[], rows: ObjectLiteral[]): MaybeAsync<void>,
};

/**
 * A key of the request a resolver claims, as its load reads it.
 */
export type KeyResolverRead<RESOLVER = IKeyResolver<any, any, any, any>> = {
    resolver: RESOLVER,
    read: KeyRead,
    /**
     * The deferred check of an included key-value relation
     * (`Relation.keyValueGate`), judging the keys a whole read of it
     * loaded.
     *
     * @deprecated removed with `relations.keyValue`.
     */
    keyValueGate?: KeyValueGate,
};
