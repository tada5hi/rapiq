/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoad, KeyLoaded } from '@rapiq/adapter-kit';
import type { IKeyResolver, ObjectLiteral } from '@rapiq/core';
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
 * generic load shape (`scope`, `parentKey`) and the query `hydrate()`
 * runs for it on the bound builder's connection and query runner.
 */
export type TypeormKeyLoad = KeyLoad & {
    /**
     * The stored names to load; undefined loads every one.
     */
    names: string[] | undefined,
    /**
     * Read the rows of the parent ids.
     */
    fetch(parentIds: unknown[]): Promise<ObjectLiteral[]>,
};

/**
 * A key resolver of `@rapiq/adapter-typeorm`.
 */
export type TypeormKeyResolver = IKeyResolver<TypeormKeyContext, SqlKeyFragment, TypeormKeyLoad[], KeyLoaded<TypeormKeyLoad>>;
