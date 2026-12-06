/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoad, KeyLoaded } from '@rapiq/adapter-kit';
import type {
    IKeyResolver,
    MaybeAsync,
    ObjectLiteral,
} from '@rapiq/core';
import type { FiltersBaseAdapter } from '../filters';

/**
 * What a key resolver of `@rapiq/adapter-sql` renders and loads in.
 */
export type SqlKeyContext = {
    /**
     * The relation path of the records a key or a load is resolved for
     * (`''` for the root): a filter leaf renders against their alias
     * (`filters.buildField('<path>.<column>')`).
     */
    path: string,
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
 * load shape (`reference`, `requires`) and how its rows are
 * read: a statement the caller runs (`build`), or a `fetch` reading them
 * itself (a remote source, say), which wins over `build`. A load with
 * neither reads no rows and mounts with none (a key computed from the
 * columns it `requires`). `fetch` is never called without references.
 */
export type SqlKeyLoad = KeyLoad & {
    /**
     * The stored names to load; undefined loads every one.
     */
    names?: string[],
    /**
     * The statement reading the rows of the references.
     */
    build?(referenceIds: unknown[]): { sql: string, params: unknown[] },
    /**
     * Read the rows of the references without a statement, at once or
     * asynchronously.
     */
    fetch?(referenceIds: unknown[]): MaybeAsync<ObjectLiteral[]>,
};

/**
 * What `IKeyResolver.mount` receives for one load of a key resolver of
 * `@rapiq/adapter-sql`.
 */
export type SqlKeyLoaded<LOAD extends SqlKeyLoad = SqlKeyLoad> = KeyLoaded<LOAD>;

/**
 * A key resolver of `@rapiq/adapter-sql`.
 */
export type SqlKeyResolver = IKeyResolver<SqlKeyContext, SqlKeyFragment, SqlKeyLoad[], SqlKeyLoaded>;

/**
 * One follow-up read for a page of records (`SqlFragments.loads`). The
 * caller reads the rows of `referenceIds(records)` with the fetched root
 * records, through `fetch` when the load has one, else by running the
 * statement `build` returns, and hands them to `merge(records, rows)`:
 *
 * ```typescript
 * for (const load of fragments.loads ?? []) {
 *     const referenceIds = load.referenceIds(records);
 *
 *     await load.merge(records, load.fetch ? load.fetch(referenceIds) : run(load.build(referenceIds)));
 * }
 * ```
 *
 * `merge` takes the rows or a Promise of them. The keys the adapter
 * appended to the selection only for the loads (references, required
 * columns) are put back onto the records for each mount and dropped
 * again after it, also when the merge fails (the rows rejecting, a
 * mount throwing or rejecting): read the references through
 * `referenceIds`, never off the records.
 *
 * For a load of a joined relation (`path` not `''`), the caller
 * assembles the root records with each related record nested under its
 * relation property name (`{ id, user: { id, ... } }`, an array for a
 * to-many relation, `null` or absent for a missing one), as an ORM
 * hydrates them. The relation's reference, appended to `columns` when
 * the relation's selection was narrowed, lives on the nested record.
 */
export type SqlLoadStatement = {
    /**
     * The relation path whose records the values mount onto (`''` for
     * the root).
     */
    path: string,
    /**
     * The stored names to load; undefined loads every one.
     */
    names?: string[],
    /**
     * The distinct references of the records at `path` reached from the
     * root `records` (null and undefined skipped); none for a load
     * without a reference. For a reference of several columns, one
     * object per distinct combination, the very objects the mount of
     * the load finds through `KeyLoaded.referenceOf`.
     */
    referenceIds(records: ObjectLiteral[]): unknown[],
    /**
     * Mount the rows (or the rows a Promise answers) onto the records at
     * `path` reached from the root `records`: the keys the adapter
     * appended to the selection only for the loads are put back for the
     * mount and dropped again after it, also when the merge fails. The
     * merge answers with a Promise when the rows or a resolver's mount
     * do; await it before the next merge and before the records are
     * read.
     */
    merge(records: ObjectLiteral[], rows: MaybeAsync<ObjectLiteral[]>): MaybeAsync<void>,
} & ({
    /**
     * The statement reading the rows of the references.
     */
    build(referenceIds: unknown[]): { sql: string, params: unknown[] },
    fetch?: undefined,
} | {
    /**
     * Read the rows of the references (the load's own `fetch`, skipped
     * without references); a load reading no rows answers none, and one
     * whose `fetch` throws a rejected Promise, for `merge` to fail with.
     */
    fetch(referenceIds: unknown[]): MaybeAsync<ObjectLiteral[]>,
    build?: undefined,
});
