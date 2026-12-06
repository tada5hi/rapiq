import type { AdapterErrorOptions } from './types';
/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject, toIssuePath } from '../utils';
import { BaseError } from './base';
import { ErrorCode } from './code';
import { buildIssue } from './issue';
import { ErrorMessage } from './messages';

/**
 * The options of a refusal of `key`, a key the request named in
 * `parameter`: one issue at the key, so the error is answered with a
 * 400 like a parse failure.
 */
function buildKeyRefusal(
    feature: string,
    parameter: 'fields' | 'filters' | 'sorts' | 'groups' | 'aggregates' | 'relations',
    key: string,
    message: string,
) : AdapterErrorOptions {
    return {
        message,
        code: ErrorCode.FEATURE_UNSUPPORTED,
        feature,
        issues: [buildIssue({
            code: ErrorCode.FEATURE_UNSUPPORTED,
            parameter,
            path: toIssuePath(key),
            message,
        })],
    };
}

export class AdapterError extends BaseError {
    public readonly feature : string | undefined;

    constructor(message?: string | AdapterErrorOptions) {
        if (isObject(message)) {
            message.message = message.message || 'An adapter error has occurred.';
        }

        super(message || 'An adapter error has occurred.');

        this.feature = isObject(message) ? message.feature : undefined;
    }

    /**
     * A filter operator the backend cannot render, optionally for one
     * key only (e.g. an ordering operator on a key the backend can
     * compare for equality only).
     */
    static operatorUnsupported(operator: string, key?: string) {
        return new this({
            message: key ?
                ErrorMessage.operatorUnsupportedForKey(operator, key) :
                `The filter operator ${operator} is not supported.`,
            code: ErrorCode.OPERATOR_UNSUPPORTED,
        });
    }

    /**
     * An operand the backend cannot bind to the column it addresses,
     * for example a filter on a date column whose value denotes no
     * instant. Refusing beats handing it to the driver, which answers
     * a malformed client value with a server error.
     */
    static keyValueInvalid(key: string) {
        const message = ErrorMessage.keyValueInvalid(key);

        // traced: the operand came from the client, so the error is
        // answered like a parse failure (the build layer's twin is not)
        return new this({
            message,
            code: ErrorCode.KEY_VALUE_INVALID,
            issues: [buildIssue({
                code: ErrorCode.KEY_VALUE_INVALID,
                path: toIssuePath(key),
                message,
            })],
        });
    }


    /**
     * A condition the built-in consumer cannot lower: either a live custom
     * implementation that needs its own consumer or detached transport data
     * that lost its behavior. Dropping it would silently widen the result set.
     */
    static conditionDetached(operator?: string) {
        return new this({
            message: `The condition${operator ? ` (${operator})` : ''} cannot be lowered by this built-in consumer. ` +
                'A custom condition needs a compatible consumer; detached transport data must be rebuilt ' +
                'with the condition helpers (eq, and, or, …) before passing it to an adapter.',
            code: ErrorCode.CONDITION_DETACHED,
        });
    }

    /**
     * A hand-built grouped query whose groups and aggregates write the
     * same row key, so one of the two values would be lost.
     */
    static outputKeyDuplicate(key: string) {
        return new this({
            message: ErrorMessage.outputKeyDuplicate(key),
            code: ErrorCode.KEY_AMBIGUOUS,
        });
    }

    /**
     * A hand-built grouped query grouping one column twice, so each row
     * would carry two values for it.
     */
    static groupColumnDuplicate(column: string) {
        return new this({
            message: ErrorMessage.groupColumnDuplicate(column),
            code: ErrorCode.KEY_AMBIGUOUS,
        });
    }

    /**
     * A driver row without a number-readable value for an output key: an
     * alias the engine truncated (63 bytes on pg), or a sum the driver
     * hydrated as formatted text. A server fault, not client input, so
     * it carries no client-facing code.
     */
    static outputValueUnreadable(key: string) {
        return new this({
            message: ErrorMessage.outputValueUnreadable(key),
            code: ErrorCode.NONE,
        });
    }

    /**
     * A key a key resolver claims, named by the request where only a
     * column works (a sort, a group, a measure), as an include, a key
     * being no relation, or by a filter while its resolver has no
     * `filter`: `featureUnsupported('<parameter>:key-resolver')`. A
     * claimed key is only mounted onto the record after the record was
     * read. The key came from the request, so the error carries an issue
     * trace and is answered with a 400, like a `*:map-key` refusal.
     */
    static keyResolverUnsupported(parameter: 'filters' | 'sorts' | 'groups' | 'aggregates' | 'relations', key: string) {
        return new this(buildKeyRefusal(
            `${parameter}:key-resolver`,
            parameter,
            key,
            ErrorMessage.keyResolverUnsupported(key, parameter),
        ));
    }

    /**
     * A filter leaf inside an `elemMatch` interior on `key`, a key a key
     * resolver claims (`featureUnsupported('filters:key-resolver-elem-match')`):
     * the interior binds every leaf to one element, which a fragment per
     * leaf cannot express. Traced at the key, like
     * {@link keyResolverUnsupported}.
     */
    static keyResolverElemMatchUnsupported(key: string) {
        return new this(buildKeyRefusal(
            'filters:key-resolver-elem-match',
            'filters',
            key,
            ErrorMessage.keyResolverElemMatchUnsupported(key),
        ));
    }

    /**
     * A filter on `key`, itself the wildcard prefix of the keys a key
     * resolver serves (`featureUnsupported('filters:key-resolver-prefix')`):
     * the prefix names the whole map, no single row. Traced at the key, like
     * {@link keyResolverUnsupported}.
     */
    static keyResolverPrefixUnsupported(key: string) {
        return new this(buildKeyRefusal(
            'filters:key-resolver-prefix',
            'filters',
            key,
            ErrorMessage.keyResolverPrefixUnsupported(key),
        ));
    }

    /**
     * The relation a key resolver loads its keys from, requested by the
     * request itself: an include of it (`parameter` `relations`) or a
     * field below it (`fields`), so `key` names the include or the field
     * (`featureUnsupported('key-value:relation-selected')`). The load
     * would replace the selection, and the adapter removes the relation
     * after mounting. Traced at the key, like
     * {@link keyResolverUnsupported}.
     */
    static keyResolverRelationSelected(parameter: 'fields' | 'relations', key: string) {
        return new this(buildKeyRefusal(
            'key-value:relation-selected',
            parameter,
            key,
            ErrorMessage.keyResolverRelationSelected(key),
        ));
    }

    /**
     * A capability the adapter lacks (`feature`, a tag such as
     * `sorts:key-resolver`), or a server configuration it refuses;
     * `message` names the cause when the tag alone does not.
     */
    static featureUnsupported(feature: string, message?: string) {
        return new this({
            message: message || `The feature ${feature} is not supported by this adapter.`,
            code: ErrorCode.FEATURE_UNSUPPORTED,
            feature,
        });
    }
}
