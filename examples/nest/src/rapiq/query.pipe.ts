/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { IQuery } from '@rapiq/core';
import { codec } from '../codec.ts';
import type { RapiqInput } from './types.ts';

export class RapiqQueryPipe implements PipeTransform<RapiqInput, Promise<IQuery>> {
    constructor(protected readonly schema: string) {}

    async transform(input: RapiqInput) : Promise<IQuery> {
        // a ParseError (or a CodecError) propagates to the RapiqExceptionFilter
        const query = await codec.decodeAsync(input.query, {
            schema: this.schema,
            context: input.context,
        });

        if (!query) {
            throw new BadRequestException('Invalid query input.');
        }

        return query;
    }
}
