/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, ICondition } from '../../parameter';
import type { MaybeAsync, ObjectLiteral } from '../../types';
import type { KeyProjection } from '../mount';
import type { IKeyResolver, KeyLoad, KeyLoaded } from '../types';

/**
 * A key computed from the columns of its records (see `defineComputedKey()`).
 */
export type ComputedKeyOptions<RECORD extends ObjectLiteral = ObjectLiteral> = {
    /**
     * The key (`fullName`), or `'<prefix>.*'` for a map of keys below
     * `prefix`.
     */
    name: string,
    /**
     * The columns of the records `compute` reads, read with them and
     * dropped again when the request did not ask for them.
     */
    requires?: string[],
    /**
     * The value of the key for a record; for a prefix name the map of
     * its keys (`{ contact, label }`).
     */
    compute(record: RECORD): unknown,
    /**
     * The condition on the columns of the records a filter leaf on the
     * key stands for (`plan.field`: the key relative to its records),
     * the same for every adapter: `isAdult` `eq` `true` stands for
     * `gte('age', 18)`. Keep it consistent with `compute`: a filter
     * never reads the computed value. The rules of
     * `IKeyResolver.condition` apply: the leaf arrives positive and the
     * adapter negates the answer, the case policy is the key's, an empty
     * `and()` stands for every record and an empty `or()` for none, an
     * absent related record is null, and the fields stay on the
     * records or their to-one relations. `undefined` for a leaf the key
     * cannot express: it is refused (`filters:key-resolver`, a 400).
     * Without it no filter reads the key.
     */
    condition?(plan: ConditionPlan): ICondition | undefined,
};

/**
 * A key read from another source (see `defineRemoteKey()`).
 */
export type RemoteKeyOptions = {
    /**
     * The key (`temperature`), or `'<prefix>.*'` for a map of keys
     * below `prefix`.
     */
    name: string,
    /**
     * The column, or columns, of the records the key is read for.
     * Default: `id`, on every adapter; a record identified otherwise (a
     * composite primary key, say) names its columns.
     */
    reference?: string | string[],
    /**
     * The value of the key per reference, for the distinct references of
     * the records of one relation path (values for one column, one
     * object per distinct combination for several, the very instances
     * the map is read with); for a prefix name a map of its keys per
     * reference. Never called without references.
     */
    fetch(references: unknown[]): MaybeAsync<Map<unknown, unknown>>,
};

/**
 * A key resolver every adapter runs as it is: it renders no backend
 * fragment (a filter leaf is its `condition`) and plans only loads of
 * the shape every adapter reads (`requires`, `reference`, `fetch`). The
 * resolvers of `defineComputedKey()` and `defineRemoteKey()` are generic, and only
 * a generic resolver may be declared on a schema
 * (`defineSchema({ keyResolvers })`).
 */
export type GenericKeyResolver = IKeyResolver<unknown, never, KeyLoad[], KeyLoaded>;

/**
 * A load of a generic resolver: the projection of names it mounts (also
 * the `names` a load statement of `@rapiq/adapter-sql` reports), the
 * columns a computed key requires, or the reference and the fetch of a
 * remote key.
 *
 * @internal
 */
export type GenericKeyLoad = KeyLoad & {
    projection: KeyProjection,
    names?: string[],
};

/**
 * The members both generic resolvers share: the mount of their name, the
 * names it serves, and the overlap check against the other resolvers of
 * their schema.
 *
 * @internal
 */
export type KeyResolverBase = Required<Pick<GenericKeyResolver, 'keyMount' | 'has' | 'validate'>>;
