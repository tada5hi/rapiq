/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Parameter, ResolutionScope } from '@rapiq/core';
import type { StringFieldPredicate } from './types';
import type {
    ParseParameterOptions,
    ParseQueryOptions,
    SchemaRegistry,
} from '@rapiq/core';

/**
 * The string-field predicate of a schema-aware encode pass: the
 * encoder must spell a string field's value the way the schema-bound
 * decoder reads it, or the round trip changes the value. `undefined`
 * without a schema: every value is encoded for scalar coercion.
 *
 * @param registry
 * @param options
 */
export function buildStringFieldPredicate(
    registry: SchemaRegistry,
    options: ParseQueryOptions | ParseParameterOptions,
) : StringFieldPredicate | undefined {
    if (typeof options.schema === 'undefined') {
        return undefined;
    }

    const scope = ResolutionScope.for(registry, Parameter.FILTERS, options.schema);

    return (field) => scope.fieldType(field) === 'string';
}
