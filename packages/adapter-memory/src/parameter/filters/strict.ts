/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '@rapiq/core';
import type { Predicate } from '../../types';
import { FiltersVisitor } from './module';

/**
 * Compile a server-authored condition case-sensitively: the context key
 * resolvers compile their row restrictions in. Not part of the package's
 * exports.
 */
export function compileStrict(condition: ICondition) : Predicate {
    return new FiltersVisitor({ caseSensitive: true }).compile(condition);
}
