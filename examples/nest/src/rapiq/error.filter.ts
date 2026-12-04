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
import { formatClientErrors } from '@rapiq/codec-url';

/**
 * Answers rapiq errors caused by the client (a contract violation, an
 * operand the column cannot hold, an unknown codec stamp) with a 400
 * listing every violation, and hands everything else to Nest's default
 * handling, so a server fault stays a 500.
 */
@Catch()
export class RapiqExceptionFilter extends BaseExceptionFilter {
    override catch(exception: unknown, host: ArgumentsHost) : void {
        const errors = formatClientErrors(exception, { status: '400' });

        super.catch(errors ? new BadRequestException({ errors }) : exception, host);
    }
}
