/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    type ArgumentsHost,
    BadRequestException,
    Catch,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import {
    ErrorCode,
    isBaseError,
    isParseError,
} from '@rapiq/core';
import { formatErrors } from '@rapiq/codec-url';

/**
 * rapiq errors caused by client input, besides a ParseError:
 * an operand the column cannot hold (raised by the adapter) and
 * an unknown codec stamp (raised by the codec).
 */
const CLIENT_ERROR_CODES : string[] = [
    ErrorCode.KEY_VALUE_INVALID,
    ErrorCode.CODEC_UNRESOLVABLE,
];

/**
 * Answers rapiq errors caused by the client with a 400 and hands
 * everything else to Nest's default handling, so a server fault
 * stays a 500.
 */
@Catch()
export class RapiqExceptionFilter extends BaseExceptionFilter {
    override catch(exception: unknown, host: ArgumentsHost) : void {
        if (isParseError(exception)) {
            // every violation of the request, not just the first one
            super.catch(new BadRequestException({ errors: formatErrors(exception.issues, { status: '400' }) }), host);

            return;
        }

        if (isBaseError(exception) && CLIENT_ERROR_CODES.includes(exception.code)) {
            super.catch(new BadRequestException({
                errors: [{
                    code: exception.code,
                    detail: exception.message,
                    status: '400',
                }],
            }), host);

            return;
        }

        super.catch(exception, host);
    }
}
