/*
 * Copyright (c) 2024.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { PaginationOptions, PaginationSchemaDescription } from './types';
import { BaseSchema } from '../../base';
import type { KeyResolutionErrorCode } from '../../resolver/constants';
import { NAME_VERDICT } from '../../resolver/verdict';

export class PaginationSchema extends BaseSchema<PaginationOptions> {
    get maxLimit() {
        return this.options.maxLimit;
    }

    // ---------------------------------------------------------

    /**
     * Serialize the declared constraints.
     */
    describe() : PaginationSchemaDescription {
        return { maxLimit: this.options.maxLimit ?? null };
    }

    /**
     * Pagination has no keys of its own to judge.
     *
     * @internal
     */
    override [NAME_VERDICT]() : KeyResolutionErrorCode | undefined {
        return undefined;
    }
}
