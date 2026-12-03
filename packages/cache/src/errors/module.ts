/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { markInstanceof } from '@ebec/core';
import type { SerializedError } from '@rapiq/core';
import { BaseError, ErrorCode, isObject } from '@rapiq/core';
import { CACHE_ERROR_MARKER } from './check';
import type { CacheErrorOptions } from './types';

/**
 * A failure of the cache layer. Never a miss: a miss is `null` from a
 * driver. Most of what throws here is configuration the deployment has to
 * fix; a lost invalidation (`invalidationFailed`, `invalidationsOverflowed`)
 * names the tags it concerned in `tags`.
 */
export class CacheError extends BaseError {
    /**
     * The tags a failed or dropped invalidation concerned; empty otherwise.
     */
    readonly tags : string[];

    constructor(message?: string | CacheErrorOptions) {
        if (isObject(message)) {
            message.message = message.message || 'A cache error has occurred.';
        }

        super(message || 'A cache error has occurred.');

        this.tags = isObject(message) && message.tags ? [...message.tags] : [];

        markInstanceof(this, CACHE_ERROR_MARKER);
    }

    /**
     * The base's wire form, plus `tags` when the error names any: a logged
     * lost invalidation keeps the tags it concerned.
     */
    override toJSON() : SerializedError & { tags?: string[] } {
        const output : SerializedError & { tags?: string[] } = super.toJSON();

        if (this.tags.length > 0) {
            output.tags = [...this.tags];
        }

        return output;
    }

    /**
     * A driver refused to bump the tags. The `TaggedCache` keeps them
     * pending and replays them; `cause` is the driver failure.
     */
    static invalidationFailed(tags: string[], cause: unknown) {
        return new this({
            message: `The invalidation of ${tags.length} tag(s) failed.`,
            code: ErrorCode.NONE,
            tags,
            cause,
        });
    }

    /**
     * The pending set is full: these tags of a failed invalidation are not
     * kept, so their bump is lost. The cache trusts no hit and stores no
     * fill until `maxTtl` plus 5 s after the latest overflow (the longest
     * such a stale entry can live, plus the margin for a write in flight);
     * normal reads resume after that window.
     */
    static invalidationsOverflowed(tags: string[]) {
        return new this({
            message: `The pending invalidations are at their limit: ${tags.length} tag(s) were not kept.`,
            code: ErrorCode.LIMIT_EXCEEDED,
            tags,
        });
    }

    /**
     * A pending invalidation cap that is not an integer of at least 1.
     */
    static maxPendingInvalidationsInvalid(value: number) {
        return new this({
            message: `The maxPendingInvalidations must be an integer of at least 1, got ${value}.`,
            code: ErrorCode.INPUT_INVALID,
        });
    }

    /**
     * The root schema handed to the tag derivation is not in the registry.
     */
    static schemaUnresolvable(name: string) {
        return new this({
            message: `The schema "${name}" could not be resolved.`,
            code: ErrorCode.SCHEMA_UNRESOLVABLE,
        });
    }

    /**
     * A relation segment the registry cannot follow. Skipping it would let
     * a result outlive a change to rows it contains, so it is refused.
     */
    static relationUnresolvable(schema: string, relation: string) {
        return new this({
            message: `The relation "${relation}" of schema "${schema}" maps onto a schema the registry does not hold.`,
            code: ErrorCode.SCHEMA_UNRESOLVABLE,
        });
    }

    /**
     * A `maxTtl` below one millisecond: every entry would lapse at once, and
     * Redis refuses the `PX 0` the scripts would send, failing every bump.
     */
    static maxTtlInvalid(value: number) {
        return new this({
            message: `The maxTtl must be a finite number of at least 1 millisecond, got ${value}.`,
            code: ErrorCode.INPUT_INVALID,
        });
    }

    /**
     * An entry ttl that is not a finite number of at least one millisecond.
     * `Number(undefined)` is NaN and slips past `??`, and a NaN ttl would
     * store an entry that never expires, voiding the `maxTtl` bound.
     */
    static ttlInvalid(value: number) {
        return new this({
            message: `The entry ttl must be a finite number of at least 1 millisecond, got ${value}.`,
            code: ErrorCode.INPUT_INVALID,
        });
    }

    /**
     * A client that prefixes every key on its own. The write and invalidate
     * scripts receive the tag keys prefixed by the client, while the read
     * script builds them from the stored tag list without that prefix, so
     * every read would miss.
     */
    static clientKeyPrefixUnsupported(keyPrefix: string) {
        return new this({
            message: `The Redis client sets the keyPrefix "${keyPrefix}", which the cache scripts cannot honor: pass the namespace as the driver prefix instead.`,
            code: ErrorCode.FEATURE_UNSUPPORTED,
        });
    }

    /**
     * A cluster client with a prefix that carries no hash tag: the keys of
     * one store would land in different slots and every script would be
     * answered with CROSSSLOT.
     */
    static prefixHashTagMissing(prefix: string) {
        return new this({
            message: `The prefix "${prefix}" carries no hash tag, which a cluster needs so every key of the store shares one slot: use e.g. "{${prefix}}".`,
            code: ErrorCode.INPUT_INVALID,
        });
    }

    /**
     * A key-value table whose `foreignKey` is the join column of no
     * `@ManyToOne` on it and that names no resolvable `parent` for a plain
     * column: its writes cannot name the parent row to bump.
     */
    static keyValueParentUnresolvable(table: string, foreignKey: string) {
        return new this({
            message: `The key-value table "${table}" has no many-to-one relation joined on "${foreignKey}" ` +
                'and no parent entity (with a single primary column or a parentKey) for it as a plain column, ' +
                'so its writes cannot invalidate the parent row.',
            code: ErrorCode.SCHEMA_UNRESOLVABLE,
        });
    }

    /**
     * A `normalizeScopedValue` hook answered something no scoped tag can
     * carry (see `isScopedTagValue`).
     */
    static scopedTagValueInvalid(schema: string, column: string) {
        return new this({
            message: `The scoped tag value normalizer answered no scoped tag value for "${schema}.${column}".`,
            code: ErrorCode.INPUT_INVALID,
        });
    }

    /**
     * A schema without a name has no tags: the name is the vocabulary.
     */
    static schemaNameUndefined() {
        return new this({
            message: 'The schema name is not defined.',
            code: ErrorCode.SCHEMA_NAME_INVALID,
        });
    }
}
