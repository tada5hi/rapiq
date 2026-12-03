/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode, SchemaError } from '@rapiq/core';
import type { SchemaTableMismatchErrorOptions } from './types';

export class SchemaTableMismatchError extends SchemaError {
    public readonly schema : string | undefined;

    public readonly table : string;

    public readonly keys : string[];

    constructor(options: SchemaTableMismatchErrorOptions) {
        super({
            message: `The ${options.schema ? `schema "${options.schema}"` : 'schema'} ` +
                `references keys unknown to the table ${options.table}: ${options.keys.join(', ')}.`,
            code: ErrorCode.SCHEMA_ENTITY_MISMATCH,
        });

        this.schema = options.schema;
        this.table = options.table;
        this.keys = options.keys;
    }
}
