/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, IFilters } from '@rapiq/core';
import {
    AdapterError,
    FilterCompoundOperator,
    FilterFieldOperator,
    ITSELF,
    isFilter,
    isFilters,
} from '@rapiq/core';
import {
    FILTER_EXPRESSION_KEYWORDS,
    FILTER_FIELD_SEGMENT_PATTERN,
} from '@rapiq/parser-expression';
import { parseFilterScalar } from '@rapiq/parser-simple';
import type { FieldTypeLookup } from '../../utils';
import { castFilterEncodeValue } from '../../utils';

/**
 * Grammar keywords of the expression dialect — a field segment
 * matching one of these would tokenize as an operator on decode.
 */
const KEYWORDS = new Set(Object.keys(FILTER_EXPRESSION_KEYWORDS));

/**
 * A field segment must survive the expression tokenizer unchanged.
 */
const FIELD_SEGMENT = new RegExp(`^(?:${FILTER_FIELD_SEGMENT_PATTERN})$`);

/**
 * Serialize a filters tree to its expression-dialect wire form,
 * e.g. and(eq(name,'John'),or(gte(age,'18'),eq(email,null))).
 * Nested compounds and elemMatch are first-class in this dialect;
 * only operators without a grammar production (REGEX, MOD, EXISTS)
 * and non-wire-safe names/values are rejected.
 *
 * Returns null for an empty root (nothing to emit). `typeOf` names
 * the field types of the schema the output is decoded with: the value
 * of a typed field is written as its cast value, quoted verbatim,
 * since the decoder reads quoted content of a typed field as text
 * and casts it to the type. `text` (an encode with `coerce: false`) writes
 * the value of every other field as quoted text too, for a receiver
 * that types it or decodes with `coerce: false`.
 */
export function serializeFiltersExpression(
    input: IFilters,
    typeOf?: FieldTypeLookup,
    text: boolean = false,
) : string | null {
    const context : SerializeContext = {
        typeOf,
        text,
        targets: [],
    };

    if (input.value.length === 0) {
        return null;
    }

    // a single root condition needs no compound wrapper — the parser
    // wraps bare conditions back into a root AND. Only and/or roots
    // may unwrap: a NOT root changes the child's meaning.
    if (
        input.value.length === 1 &&
        isFilter(input.value[0]) &&
        (
            input.operator === FilterCompoundOperator.AND ||
            input.operator === FilterCompoundOperator.OR
        )
    ) {
        return serializeCondition(input.value[0], false, context);
    }

    return serializeCompound(input, false, context);
}

/**
 * `targets` are the fields of the enclosing elemMatch operators, so an
 * interior field is looked up in its interior, as the decoder reads it.
 */
type SerializeContext = {
    typeOf?: FieldTypeLookup,
    text: boolean,
    targets: readonly string[],
};

function serializeCompound(
    input: IFilters,
    insideElemMatch: boolean,
    context: SerializeContext,
) : string {
    if (input.value.length === 0) {
        // an empty compound has no grammar production — and() is a
        // syntax error on decode.
        throw AdapterError.featureUnsupported('filters:compound:empty');
    }

    const children = input.value.map(
        (child) => serializeCondition(child, insideElemMatch, context),
    );

    switch (input.operator) {
        case FilterCompoundOperator.AND:
        case FilterCompoundOperator.OR: {
            return `${input.operator}(${children.join(',')})`;
        }
        case FilterCompoundOperator.NOT: {
            // the grammar production takes a single interior —
            // multiple children negate their conjunction.
            if (children.length === 1) {
                return `not(${children[0]})`;
            }

            return `not(and(${children.join(',')}))`;
        }
        default: {
            // e.g. 'nor' — no expression grammar production; emitting
            // it verbatim would produce an undecodable token.
            throw AdapterError.operatorUnsupported(input.operator);
        }
    }
}

function serializeCondition(
    node: ICondition,
    insideElemMatch: boolean,
    context: SerializeContext,
) : string {
    if (isFilters(node)) {
        return serializeCompound(node, insideElemMatch, context);
    }

    if (!isFilter(node)) {
        throw AdapterError.featureUnsupported('filters:condition');
    }

    const field = serializeField(node.field, insideElemMatch);
    const type = context.typeOf && field !== ITSELF ?
        context.typeOf(field, context.targets) :
        undefined;
    const text = !!type || context.text;
    const value = type ?
        castFilterEncodeValue(type, node.operator, node.value) :
        node.value;

    switch (node.operator) {
        case FilterFieldOperator.EQUAL: {
            return `eq(${field},${serializeValue(value, text)})`;
        }
        case FilterFieldOperator.NOT_EQUAL: {
            return `not(eq(${field},${serializeValue(value, text)}))`;
        }
        case FilterFieldOperator.LESS_THAN: {
            return `lt(${field},${serializeValue(value, text)})`;
        }
        case FilterFieldOperator.LESS_THAN_EQUAL: {
            return `lte(${field},${serializeValue(value, text)})`;
        }
        case FilterFieldOperator.GREATER_THAN: {
            return `gt(${field},${serializeValue(value, text)})`;
        }
        case FilterFieldOperator.GREATER_THAN_EQUAL: {
            return `gte(${field},${serializeValue(value, text)})`;
        }
        case FilterFieldOperator.IN: {
            return `in(${field}${serializeList(value, text)})`;
        }
        case FilterFieldOperator.NOT_IN: {
            return `nin(${field}${serializeList(value, text)})`;
        }
        case FilterFieldOperator.CONTAINS: {
            return `contains(${field},${serializeMatchText(node.value)})`;
        }
        case FilterFieldOperator.NOT_CONTAINS: {
            return `not(contains(${field},${serializeMatchText(node.value)}))`;
        }
        case FilterFieldOperator.STARTS_WITH: {
            return `startsWith(${field},${serializeMatchText(node.value)})`;
        }
        case FilterFieldOperator.NOT_STARTS_WITH: {
            return `not(startsWith(${field},${serializeMatchText(node.value)}))`;
        }
        case FilterFieldOperator.ENDS_WITH: {
            return `endsWith(${field},${serializeMatchText(node.value)})`;
        }
        case FilterFieldOperator.NOT_ENDS_WITH: {
            return `not(endsWith(${field},${serializeMatchText(node.value)}))`;
        }
        case FilterFieldOperator.ELEM_MATCH: {
            const interior = node.value as ICondition;

            if (!isFilter(interior) && !isFilters(interior)) {
                throw AdapterError.featureUnsupported('filters:elemMatch:value');
            }

            return `elemMatch(${field},${serializeCondition(interior, true, {
                ...context,
                targets: field === ITSELF ? context.targets : [...context.targets, field],
            })})`;
        }
        case FilterFieldOperator.SIZE: {
            // the decoder rejects anything but a non-negative integer —
            // fail loudly here instead of emitting an undecodable token.
            if (
                typeof node.value !== 'number' ||
                !Number.isSafeInteger(node.value) ||
                node.value < 0
            ) {
                throw AdapterError.featureUnsupported('filters:size:value');
            }

            return `size(${field},${serializeValue(node.value, text)})`;
        }
        default: {
            // REGEX, MOD, EXISTS, ... have no expression grammar
            // production.
            throw AdapterError.operatorUnsupported(node.operator);
        }
    }
}

function serializeField(input: string, insideElemMatch: boolean) : string {
    // the ITSELF marker has a dedicated token — legal only inside an
    // elemMatch interior, where it references the array element.
    if (input === ITSELF) {
        if (!insideElemMatch) {
            throw AdapterError.featureUnsupported(`filters:field:${input}`);
        }

        return input;
    }

    const segments = input.split('.');

    for (const segment of segments) {
        if (
            !FIELD_SEGMENT.test(segment) ||
            KEYWORDS.has(segment)
        ) {
            throw AdapterError.featureUnsupported(`filters:field:${input}`);
        }
    }

    return input;
}

/**
 * `text` marks the (cast) value of a typed field, or any value of an
 * encode with `coerce: false`: the decoder hands its quoted content
 * verbatim to the cast, so quoting is all the round trip needs. A bare
 * null stays the null check for every type.
 */
function serializeValue(input: unknown, text: boolean = false) : string {
    if (
        typeof input === 'undefined' ||
        input === null
    ) {
        return 'null';
    }

    if (
        text &&
        (
            typeof input === 'string' ||
            typeof input === 'boolean' ||
            typeof input === 'bigint' ||
            (typeof input === 'number' && Number.isFinite(input))
        )
    ) {
        return quote(`${input}`);
    }

    if (typeof input === 'string') {
        // on an untyped field the decoder trims and type-coerces
        // quoted content. Only a pure type normalization ('5' → 5,
        // 'true' → true) preserves the condition's semantics;
        // anything else must fail loudly:
        // ' John ' decodes trimmed, 'null' becomes an IS NULL check,
        // '0xFF' becomes the number 255.
        const decoded = parseFilterScalar(input);
        const roundTrips = typeof decoded === 'string' ?
            decoded === input :
            decoded !== null && `${decoded}` === input;

        if (!roundTrips) {
            throw AdapterError.featureUnsupported('filters:value:text');
        }

        return quote(input);
    }

    if (typeof input === 'number') {
        if (Number.isNaN(input)) {
            // 'NaN' fails Number() coercion on decode and would come
            // back as the string 'NaN'.
            throw AdapterError.featureUnsupported('filters:value:number');
        }

        // quoted; the decoder coerces the scalar type back.
        return quote(`${input}`);
    }

    if (typeof input === 'bigint') {
        // an untyped field reads the digits back as a number, which
        // keeps them only within the safe integer magnitude.
        if (!Number.isSafeInteger(Number(input))) {
            throw AdapterError.featureUnsupported('filters:value:number');
        }

        return quote(`${input}`);
    }

    if (typeof input === 'boolean') {
        return quote(`${input}`);
    }

    throw AdapterError.featureUnsupported('filters:value:type');
}

function quote(text: string) : string {
    return `'${text.replace(/'/g, '\'\'')}'`;
}

function serializeList(input: unknown, text: boolean) : string {
    const value = Array.isArray(input) ? input : [input];

    return value
        .map((element) => `,${serializeValue(element, text)}`)
        .join('');
}

/**
 * Match text (contains/startsWith/endsWith) is transport text: the
 * decoder keeps an anchored pattern verbatim rather than coercing it
 * through the scalar grammar, so quoting is all the round trip needs.
 */
function serializeMatchText(input: unknown) : string {
    return quote(typeof input === 'string' ? input : `${input}`);
}
