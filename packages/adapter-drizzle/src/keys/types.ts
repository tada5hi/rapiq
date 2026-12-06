/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    KeyRelationContext,
    KeyRelationHydrator,
    KeyRelationLoad,
    KeyRelationLoaded,
} from '@rapiq/adapter-kit';
import type { IKeyResolver } from '@rapiq/core';
import type { Where } from '../adapter/types';

/**
 * What a key resolver of `@rapiq/adapter-drizzle` renders in: the table
 * of a relation path (`IMetadata.getTable`), the columns and relations
 * of a table (`IMetadata.hasField`), a server-authored condition as a
 * `where` and the case fold of an equality.
 */
export type DrizzleKeyContext = KeyRelationContext<Where> & {
    /**
     * The operator object of an equality with `value` on the column at
     * `path` (`{ eq: value }`), case-folded where the dialect and the
     * column allow it (`{ ilike: <escaped value> }`).
     */
    buildEquality(path: string, value: unknown, caseFold: boolean): Record<string, unknown>,
};

/**
 * The fragment a filter leaf on a claimed key becomes: a `where` on the
 * record of the key's scope, or `true` / `false` for a leaf that always
 * or never holds. The adapter adds the to-one hops to that record.
 */
export type DrizzleKeyFragment = Where | boolean;

/**
 * One load of a record read: a `many` relation of the records of
 * `scope` the adapter loads through `with` with `args`, nested in the
 * records `findMany` returns, for the resolver to mount from, and the
 * columns of those records the mount reads (`requires`, selected on a
 * level the fieldset narrows). A load without a relation reads no rows.
 */
export type DrizzleKeyLoad = KeyRelationLoad;

/**
 * What `hydrate` hands to `IKeyResolver.mount` for one load: the rows of
 * its relation read off the records (none without a relation) and the
 * record each was read off.
 */
export type DrizzleKeyLoaded<LOAD extends DrizzleKeyLoad = DrizzleKeyLoad> = KeyRelationLoaded<LOAD>;

/**
 * A key resolver of `@rapiq/adapter-drizzle`.
 */
export type DrizzleKeyResolver = IKeyResolver<DrizzleKeyContext, DrizzleKeyFragment, DrizzleKeyLoad[], DrizzleKeyLoaded>;

/**
 * Mount the keys a query loads onto the records `findMany(config)`
 * returned, in place, and remove the relations of rows; records it
 * hydrated before are skipped. Synchronous unless a resolver's mount
 * answers with a Promise.
 */
export type DrizzleKeyHydrator = KeyRelationHydrator;
