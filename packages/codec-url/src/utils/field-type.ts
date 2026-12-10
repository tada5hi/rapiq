/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Parameter,
    ResolutionScope,
    castFilterValue,
    readsFilterValueAsText,
} from '@rapiq/core';
import type {
    FieldType,
    ParseParameterOptions,
    ParseQueryOptions,
    SchemaRegistry,
} from '@rapiq/core';
import type { FieldTypeLookup } from './types';

/**
 * The field-type lookup of a schema-aware encode pass: the encoder
 * must spell a typed field's value the way the schema-bound decoder
 * reads it, or the round trip changes the value. `undefined` without
 * a schema: every value is encoded for scalar coercion. A `json`
 * field reads untyped on decode, so the lookup does not type it.
 *
 * The first pass encodes client keys, so `canonical` unset resolves
 * a key (aliases, relation aliases included) before the lookup; a key
 * that does not resolve is untyped and left to the decoder's verdict.
 * The pass after the decode encodes canonical keys (`canonical: true`),
 * which must not be mapped a second time.
 *
 * @param registry
 * @param options
 * @param canonical
 */
export function buildFieldTypeLookup(
    registry: SchemaRegistry,
    options: ParseQueryOptions | ParseParameterOptions,
    canonical: boolean = false,
) : FieldTypeLookup | undefined {
    if (typeof options.schema === 'undefined') {
        return undefined;
    }

    const scope = ResolutionScope.for(registry, Parameter.FILTERS, options.schema);

    const textOnly = (type: FieldType | undefined) => (readsFilterValueAsText(type) ? type : undefined);

    if (canonical) {
        return (field) => textOnly(scope.fieldType(field));
    }

    const silent = scope.silent();

    return (field) => {
        const resolved = silent.resolveKey(field);

        return resolved.success ?
            textOnly(resolved.scope.fieldType(resolved.name)) :
            undefined;
    };
}

/**
 * The value an encoder writes for a filter on a field of the declared
 * `type`: the cast value (e.g. a Date as its ISO string, a uuid in its
 * canonical form), so the decoder's cast reads it back unchanged. An
 * enum member matches exactly here; a value the cast refuses is written
 * as given, for the decode pass to judge under the schema's policy.
 *
 * @param type
 * @param operator
 * @param value
 */
export function castFilterEncodeValue(
    type: FieldType,
    operator: string,
    value: unknown,
) : unknown {
    const cast = castFilterValue(type, operator, value, { caseSensitive: true });

    return cast.success ? cast.value : value;
}
