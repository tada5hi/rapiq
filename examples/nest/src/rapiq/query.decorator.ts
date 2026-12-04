/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { type ExecutionContext, createParamDecorator } from '@nestjs/common';
import { RapiqQueryPipe } from './query.pipe.ts';
import type { RapiqInput } from './types.ts';

const RapiqInputParam = createParamDecorator(
    (_data: unknown, ctx: ExecutionContext) : RapiqInput => {
        const request = ctx.switchToHttp().getRequest();
        const url : string = request.originalUrl ?? request.url;
        const index = url.indexOf('?');

        return {
            query: index === -1 ? '' : url.substring(index + 1),
            // forwarded to the schema validate hooks as the parse context
            context: request.user,
        };
    },
);

export const RapiqQuery = (schema: string) => RapiqInputParam(
    undefined,
    new RapiqQueryPipe(schema),
);
