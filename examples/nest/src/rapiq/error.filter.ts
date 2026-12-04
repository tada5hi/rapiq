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
import { isBaseError } from '@rapiq/core';
import { formatIssues } from '@rapiq/codec-url';

/**
 * A rapiq error carries an issue trace exactly when the client caused it
 * (a contract violation, an operand the column cannot hold, an unknown
 * codec stamp): answer those with a 400 listing every violation and hand
 * everything else to Nest's default handling, so a server fault stays a
 * 500.
 */
@Catch()
export class RapiqExceptionFilter extends BaseExceptionFilter {
    override catch(exception: unknown, host: ArgumentsHost) : void {
        if (isBaseError(exception) && exception.issues.length > 0) {
            super.catch(new BadRequestException({ errors: formatIssues(exception.issues, { status: '400' }) }), host);

            return;
        }

        super.catch(exception, host);
    }
}
