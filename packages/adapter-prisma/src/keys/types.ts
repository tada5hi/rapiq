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
 * What a key resolver of `@rapiq/adapter-prisma` renders in: the model
 * of a relation path (`IMetadata.getModel`), the fields of a model
 * (`IMetadata.hasField`), a server-authored condition as a `where` and
 * the case fold of an equality.
 */
export type PrismaKeyContext = KeyRelationContext<Where> & {
    /**
     * The members a case-folded equality on the field at `path` comparing
     * `values` adds (`{ mode: 'insensitive' }`), none when the connector,
     * the field or a value vetoes the fold.
     */
    buildMode(path: string, caseFold: boolean, values?: unknown[]): Record<string, string>,
};

/**
 * The fragment a filter leaf on a claimed key becomes: a `where` on the
 * record of the key's scope, or `true` / `false` for a leaf that always
 * or never holds. The adapter adds the to-one hops to that record.
 */
export type PrismaKeyFragment = Where | boolean;

/**
 * One load of a record read: a to-many relation of the records of
 * `scope` the adapter selects with `args`, nested in the records
 * `findMany` returns, for the resolver to mount from, and the fields of
 * those records the mount reads (`requires`, selected on a level the
 * fieldset narrows). A load without a relation reads no rows.
 */
export type PrismaKeyLoad = KeyRelationLoad;

/**
 * What `hydrate` hands to `IKeyResolver.mount` for one load: the rows of
 * its relation read off the records (none without a relation) and the
 * record each was read off.
 */
export type PrismaKeyLoaded<LOAD extends PrismaKeyLoad = PrismaKeyLoad> = KeyRelationLoaded<LOAD>;

/**
 * A key resolver of `@rapiq/adapter-prisma`.
 */
export type PrismaKeyResolver = IKeyResolver<PrismaKeyContext, PrismaKeyFragment, PrismaKeyLoad[], PrismaKeyLoaded>;

/**
 * Mount the keys a query loads onto the records `findMany(args)`
 * returned, in place, and remove the relations of rows; records it
 * hydrated before are skipped. Synchronous unless a resolver's mount
 * answers with a Promise.
 */
export type PrismaKeyHydrator = KeyRelationHydrator;
