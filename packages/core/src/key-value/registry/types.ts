/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueGate } from '../../parameter';
import type { FieldOperator } from '../../schema';
import type { ObjectLiteral } from '../../types';
import type { KeyValueSource } from '../types';

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueResolved<T extends KeyValueSource = KeyValueSource> = {
    source: T,
    /**
     * The scope the key resolved in: `''` for the root, otherwise the
     * relation path the key is prefixed with (`user.locale` -> `user`).
     */
    scope: string,
    /**
     * The stored key.
     */
    key: string,
    /**
     * The requested name: relative to the scope for a flat mount
     * (`user.locale` -> `locale`), relative to the relation for a
     * nested one (`attributes.app.theme` -> `app.theme`).
     */
    name: string,
};

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueSelection<T extends KeyValueSource = KeyValueSource> = {
    source: T,
    /**
     * The scope to load for: `''` for the root, otherwise the relation
     * path whose entities the values mount onto.
     */
    scope: string,
    /**
     * undefined = every stored entry of the source
     */
    names: string[] | undefined,
    /**
     * Stored names excluded by the request, set only when `names` is
     * undefined: the load reads every entry, the mount skips these.
     */
    excluded?: string[],
    /**
     * The deferred key gate of the relation a nested mount serves, set
     * only when `names` is undefined (a whole-map read): the loaded names
     * run through it as `<relation>.<name>` before mounting (see
     * `gateKeyValueSelection()`). Named keys were gated at parse time.
     */
    keyValueGate?: KeyValueGate,
};

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueRowReader = {
    parentOf(record: ObjectLiteral): unknown,
    parentOfRow(row: ObjectLiteral): unknown,
    nameOfRow(row: ObjectLiteral): string,
};

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueSelectField = {
    name: string,
    operator?: `${FieldOperator}`,
};

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueSelectOptions = {
    /**
     * The included root relations: a nested mount serving one of them
     * loads every entry (minus the excluded) without key fields.
     */
    relations?: string[],
    /**
     * The included relation paths: an owned scope among them loads
     * every served name (minus the excluded) when its fields do not
     * name one. The root scope (`''`) is always eligible.
     */
    scopes?: string[],
};

/**
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export type KeyValueSourceRegistryOptions<T extends KeyValueSource = KeyValueSource> = {
    /**
     * The owners of a source: the entities its entries hang off. The
     * sources sharing an owner must not overlap. Default: the root
     * only (`['']`).
     */
    ownersOf?: (item: T) => unknown[],
    /**
     * The owner a scope addresses (`''` = the root), `undefined` when
     * the scope has none. A source serves a scope when the scope's
     * owner is one of its owners. Default: the scope itself, so a
     * source listing relation paths as owners serves those paths.
     */
    ownerAt?: (scope: string) => unknown,
};

/**
 * The key-value sources of one adapter: name resolution per scope,
 * load selection and mounting. Sub-adapters and loads depend on this
 * contract; `KeyValueSourceRegistry` is the built-in implementation.
 *
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export interface IKeyValueSourceRegistry<T extends KeyValueSource = KeyValueSource> {
    /**
     * The number of sources.
     */
    readonly size: number;

    /**
     * Resolve a key to the source serving it: at the root an undotted
     * name of a flat mount or `<relation>.<key>` of a nested one, below
     * it `<scope>.<name>` of a flat mount the scope's owner owns.
     */
    resolve(key: string): KeyValueResolved<T> | undefined;

    /**
     * Refuse keys (stored properties and relations) of an owner (default: the
     * root's) a source of the same owner also serves.
     */
    assertNoOverlap(keys: string[], owner?: unknown): void;

    /**
     * Which stored names each source loads, per scope, for a fieldset
     * of served keys: a nested source loads only for an included
     * relation or requested keys, a flat one at the root and for each
     * included scope it serves.
     */
    select(fields: KeyValueSelectField[], options?: KeyValueSelectOptions): KeyValueSelection<T>[];

    /**
     * Whether a root mount serves the root relation `name` as a whole,
     * so it must not be joined.
     */
    isRelation(name: string): boolean;

    /**
     * Whether a root nested mount serves `key` as `<relation>.<key>`.
     */
    isRelationKey(key: string): boolean;

    /**
     * Mount loaded entries onto the given records (the entities of the
     * selection's scope). A nested source mounts a map per record,
     * empty for a parent without entries.
     */
    mount(
        records: ObjectLiteral[],
        selection: KeyValueSelection<T>,
        rows: ObjectLiteral[],
        read: KeyValueRowReader,
    ): void;
}
