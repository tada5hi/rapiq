/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoad, KeyLoaded } from '@rapiq/adapter-kit';
import type { IKeyResolver, MaybeAsync, ObjectLiteral } from '@rapiq/core';
import type { SqlKeyContext, SqlKeyFragment } from '@rapiq/adapter-sql';
import type { SelectQueryBuilder } from 'typeorm';

/**
 * What a key resolver of `@rapiq/adapter-typeorm` renders and loads in:
 * the SQL context plus the query builder the key is read for (the bound
 * builder, or the builder of a correlated `EXISTS`).
 */
export type TypeormKeyContext = SqlKeyContext & {
    queryBuilder: SelectQueryBuilder<any>,
};

/**
 * One batched load of a key resolver of `@rapiq/adapter-typeorm`: the
 * generic load shape (`scope`, `reference`, `requires`) and how
 * `hydrate()` reads its rows (`fetch`: a query on the bound builder's
 * connection, a remote source). A load without `fetch` reads no rows
 * and mounts with none (a key computed from the columns it requires).
 */
export type TypeormKeyLoad = KeyLoad & {
    /**
     * The stored names to load; undefined loads every one.
     */
    names?: string[],
    /**
     * Read the rows of the references, at once or asynchronously; never
     * called without references.
     */
    fetch?(referenceIds: unknown[]): MaybeAsync<ObjectLiteral[]>,
};

/**
 * What `IKeyResolver.mount` receives for one load of a key resolver of
 * `@rapiq/adapter-typeorm`.
 */
export type TypeormKeyLoaded<LOAD extends TypeormKeyLoad = TypeormKeyLoad> = KeyLoaded<LOAD>;

/**
 * A key resolver of `@rapiq/adapter-typeorm`.
 */
export type TypeormKeyResolver = IKeyResolver<TypeormKeyContext, SqlKeyFragment, TypeormKeyLoad[], TypeormKeyLoaded>;
