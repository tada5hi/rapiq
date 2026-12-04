/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { BadRequestException, type PipeTransform } from '@nestjs/common';
import { type IQuery, isParseError } from '@rapiq/core';
import { formatErrors } from '@rapiq/codec-url';
import { codec } from '../codec.ts';
import type { RapiqInput } from './types.ts';

export class RapiqQueryPipe implements PipeTransform<RapiqInput, Promise<IQuery>> {
    constructor(protected readonly schema: string) {}

    async transform(input: RapiqInput) : Promise<IQuery> {
        let query : IQuery | null;

        try {
            query = await codec.decodeAsync(input.query, {
                schema: this.schema,
                context: input.context,
            });
        } catch (e) {
            if (isParseError(e)) {
                // every violation of the request, not just the first one
                throw new BadRequestException({ errors: formatErrors(e.issues, { status: '400' }) });
            }

            throw e;
        }

        if (!query) {
            throw new BadRequestException('Invalid query input.');
        }

        return query;
    }
}
