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
