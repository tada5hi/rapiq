/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject } from '../utils';
import { BaseError } from './base';
import { ErrorCode } from './code';
import { buildIssue } from './issue';
import type { BaseErrorOptions } from './types';

export class CodecError extends BaseError {
    constructor(message?: string | BaseErrorOptions) {
        if (isObject(message)) {
            message.message = message.message || 'A codec error has occurred.';
        }

        super(message || 'A codec error has occurred.');
    }

    static notResolvable(name?: string) {
        const message = name ?
            `The codec ${name} could not be resolved.` :
            'No codec could be resolved.';

        // traced: a stamp the client sent, answered like a parse failure
        return new this({
            message,
            code: ErrorCode.CODEC_UNRESOLVABLE,
            issues: [buildIssue({
                code: ErrorCode.CODEC_UNRESOLVABLE,
                path: [],
                message,
            })],
        });
    }
}
