/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    FILTER_OPERATOR_SEMANTICS,
    Parameter,
    ResolutionScope,
    castFilterValue,
    deserialize,
    normalizeFieldType,
    readsFilterValueAsText,
    serialize,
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
 * a schema: every value is encoded for scalar coercion.
 *
 * The first pass encodes client keys, so `canonical` unset resolves
 * a key (aliases, relation aliases included) before the lookup; a key
 * that does not resolve is untyped and left to the decoder's verdict.
 * The pass after the decode encodes canonical keys (`canonical: true`),
 * which must not be mapped a second time. Either way an `elemMatch`
 * interior is entered like the decoder enters it: a registered
 * relation binds its schema, any other target an element scope, which
 * is untyped.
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

    // the call-time strict override judges keys as the decoder does.
    const root : ResolutionScope<'filters'> = ResolutionScope.for(registry, Parameter.FILTERS, options.schema, { strict: options.strict }).silent();

    const locate = (
        scope: ResolutionScope<'filters'>,
        key: string,
        target: boolean,
    ) : { scope: ResolutionScope<'filters'>, name: string } | undefined => {
        if (canonical) {
            return scope.lookupOwner(key);
        }

        const resolved = scope.resolveKey(key, key, { relationTarget: target });

        return resolved.success ? resolved : undefined;
    };

    return (field, targets = []) => {
        let scope : ResolutionScope<'filters'> = root;

        for (const target of targets) {
            const located = locate(scope, target, true);

            if (!located) {
                return undefined;
            }

            const interior = located.scope.descendElement(located.name);

            if (!(interior instanceof ResolutionScope)) {
                return undefined;
            }

            scope = interior;
        }

        const located = locate(scope, field, false);
        const type = located ? located.scope.fieldType(located.name) : undefined;

        return readsFilterValueAsText(type) ? type : undefined;
    };
}

/**
 * The wire text of a boolean, number or `BigInt` value, as the decoder of a
 * typed field reads it (each element of a list); `undefined` for any
 * other value or a list holding one.
 */
function toWireText(value: unknown) : unknown {
    if (Array.isArray(value)) {
        const output : unknown[] = [];

        for (const element of value) {
            const text = element === null ? null : toWireText(element);

            if (typeof text === 'undefined') {
                return undefined;
            }

            output.push(text);
        }

        return output;
    }

    if (
        typeof value === 'boolean' ||
        typeof value === 'bigint' ||
        (typeof value === 'number' && Number.isFinite(value))
    ) {
        return `${value}`;
    }

    return undefined;
}

/**
 * The wire text of a `json` operand, which the decoder reads back with
 * `deserialize`: a string `deserialize` would read as another value
 * (`'7'`, `'true'`, `'null'`, `'"x"'`) is written as its JSON string
 * literal, a number or a boolean as its literal (each element of a
 * list); any other value as given.
 */
function toJsonWireValue(value: unknown) : unknown {
    if (Array.isArray(value)) {
        return value.map((element) => toJsonWireValue(element));
    }

    if (typeof value === 'string') {
        return deserialize(value) === value ? value : JSON.stringify(value);
    }

    if (typeof value === 'number' || typeof value === 'boolean') {
        return serialize(value);
    }

    return value;
}

/**
 * The cast value as the decoder reads it back: a `Date` (the `date`
 * type) as its ISO string, each element of a list alike.
 */
function toWireValue(value: unknown) : unknown {
    if (Array.isArray(value)) {
        return value.map((element) => toWireValue(element));
    }

    return value instanceof Date ? value.toISOString() : value;
}

/**
 * Whether the operand of `operator` is read as a value of the field's
 * type (equality, ordering, membership).
 */
function isCastOperator(operator: string) : boolean {
    if (!Object.hasOwn(FILTER_OPERATOR_SEMANTICS, operator)) {
        return false;
    }

    const { family } = FILTER_OPERATOR_SEMANTICS[operator as keyof typeof FILTER_OPERATOR_SEMANTICS];

    return family === 'equality' || family === 'ordering' || family === 'membership';
}

/**
 * The value an encoder writes for a filter on a field of the declared
 * `type`: the cast value (e.g. a `Date` as its ISO string, a uuid in
 * its canonical form), so the decoder's cast reads it back unchanged.
 * A `json` operand is written as text `deserialize` reads back to the
 * same value (`'7'` as `'"7"'`). An enum member matches exactly here;
 * a value the cast refuses is written as given, for the decode pass to
 * judge under the schema's policy.
 *
 * A refused boolean or number whose wire text the type accepts (`true`
 * on `{ type: 'string', enum: ['true'] }`) would lose its refusal on
 * the wire: the encoder refuses it (`AdapterError`, `filters:value:type`).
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
    // an operand of a built query is a native value, not wire text: a
    // json string (`'NaN'`, `'{"a":1}'`) is judged as the string it is,
    // then quoted so the decoder's `deserialize` reads it back.
    const cast = castFilterValue(type, operator, value, { caseSensitive: true, native: true });

    if (cast.success) {
        if (normalizeFieldType(type).type === 'json' && isCastOperator(operator)) {
            return toJsonWireValue(value);
        }

        return toWireValue(cast.value);
    }

    const text = toWireText(value);

    if (
        typeof text !== 'undefined' &&
        castFilterValue(type, operator, text).success
    ) {
        throw AdapterError.featureUnsupported('filters:value:type');
    }

    return value;
}
