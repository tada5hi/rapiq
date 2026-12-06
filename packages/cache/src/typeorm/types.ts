/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { SchemaRegistry } from '@rapiq/core';
import type { EntityMetadata, EntityTarget } from 'typeorm';
import type { ITaggedCache, ScopedTagValueNormalizer } from '../types';

/**
 * A table the cache tracks by name alone, without a rapiq schema: a write
 * bumps its collection tag and its record tag, and the registry is never
 * asked for it (so no scoped tag, and no `schemaUnresolvable` report).
 */
export type CacheInvalidationSchemaTarget = {
    name: string,
    schema: false,
};

/**
 * A `(name, value)` side table serving fields of its parent (structurally
 * the descriptor `@rapiq/adapter-typeorm` takes). A write to one of its
 * rows is an update of the parent: the parent's collection tag, the record
 * tag of `row[foreignKey]` and, when the parent schema declares `indexes`,
 * its scoped tags are bumped.
 */
export type CacheInvalidationKeyValueTable = {
    target: EntityTarget<any>,
    /**
     * The column (property or database name) on `target` that names the
     * parent row: the join column of a `@ManyToOne`, whose related entity
     * is the parent, or a plain column, which needs {@link parent}.
     */
    foreignKey: string,
    /**
     * The parent entity, for a `foreignKey` that is a plain column with no
     * `@ManyToOne` (the `@rapiq/adapter-typeorm` descriptor names no
     * parent: it serves the entity it is applied to). Ignored when a
     * `@ManyToOne` joins on `foreignKey`.
     */
    parent?: EntityTarget<any>,
    /**
     * The property of {@link parent} that `foreignKey` holds. Default:
     * its single primary column. The `reference` of the adapter's key
     * table resolver.
     */
    parentKey?: string,
};

export type CacheInvalidationSubscriberOptions = {
    cache: Pick<ITaggedCache, 'invalidate'>,
    /**
     * The registry the reading side derives its tags from: the scoped tags a
     * written row bumps come from the same `indexes` declaration.
     */
    registry: SchemaRegistry,
    /**
     * The rapiq schema name of an entity, or `undefined` for a table the
     * cache does not track. A name the registry lacks is reported to
     * `onError` on every write, so a typo in the mapping stays visible.
     * `{ name, schema: false }` tracks a table deliberately without a
     * schema: its collection and record tags are bumped, and the registry
     * is not consulted.
     */
    resolveSchemaName: (metadata: EntityMetadata) => string | CacheInvalidationSchemaTarget | undefined,
    /**
     * The canonical spelling of every scoped tag value the subscriber
     * bumps (row values old and new, the `null` scope, cascade keys, the
     * latter with the child's schema and column). Hand the reading side
     * (`rememberQuery`, `collectQueryTags`) the same function. A throw, or
     * an answer that is no scoped tag value, is reported to `onError` and
     * the raw value is bumped instead, which does not reach a reader tagged
     * with the canonical spelling (it stays until its ttl): keep the
     * function total. Default: the value as written.
     */
    normalizeScopedValue?: ScopedTagValueNormalizer,
    /**
     * Key-value tables whose writes bump their parent row. A table whose
     * parent cannot be resolved (a `foreignKey` matching no `@ManyToOne`
     * join column, and no `parent` naming the entity a plain column
     * points to) is a configuration fault: it is reported to `onError`
     * once, at the first write of that table, or, without `onError`,
     * thrown from that write's hook, so its parent never goes stale
     * silently.
     */
    keyValueTables?: CacheInvalidationKeyValueTable[],
    /**
     * Where a failed bump is reported. Default: dropped, except for an
     * unresolvable key-value table (see `keyValueTables`), which is then
     * thrown. A hook never rethrows a bump failure, since a failure there
     * would fail the request after its write committed. From a
     * `TaggedCache` the error is
     * `CacheError.invalidationFailed`: the tags it could not bump are in
     * `tags`, the driver failure is its `cause`. They stay pending there
     * for replay only while the pending set has room: tags beyond
     * `maxPendingInvalidations` are not kept, never replay, and are
     * reported separately as `CacheError.invalidationsOverflowed`.
     */
    onError?: (error: unknown) => void,
};
