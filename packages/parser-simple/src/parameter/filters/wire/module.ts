/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    FILTER_OPERATOR_SEMANTICS,
    FilterFieldOperator,
    FiltersParseError,
} from '@rapiq/core';
import type { Scalar } from '@rapiq/core';
import {
    FILTER_WIRE_NEGATION,
    FILTER_WIRE_SPEC,
    FilterWireDecodeFailure,
} from './constants';
import { parseFilterScalar } from './scalar';
import type {
    FilterWireCondition,
    FilterWireDecodeResult,
    FilterWireEncodeInput,
    FilterWireMarkerSpec,
    FilterWireValueOptions,
} from './types';

/**
 * Decode precedence: the table's declared row order (G5).
 */
const ROWS = Object.entries(FILTER_WIRE_SPEC) as [
    keyof typeof FILTER_WIRE_SPEC,
    FilterWireMarkerSpec,
][];

/**
 * positive operator → its negation twin, inverted once from core's
 * semantics table so the wire grammar never re-states the
 * complement relation.
 */
const COMPLEMENT_OF : Partial<
    Record<`${FilterFieldOperator}`, `${FilterFieldOperator}`>
> = {};
const semanticKeys = Object.keys(FILTER_OPERATOR_SEMANTICS) as
(keyof typeof FILTER_OPERATOR_SEMANTICS)[];

for (const key of semanticKeys) {
    const semantics = FILTER_OPERATOR_SEMANTICS[key];

    if ('complementOf' in semantics) {
        COMPLEMENT_OF[semantics.complementOf] = key;
    }
}

type ValueOptions = Required<FilterWireValueOptions>;

function isNullLiteral(input: string) : boolean {
    return input.trim().toLowerCase() === 'null';
}

function normalizeOptions(options: FilterWireValueOptions) : ValueOptions {
    return { coerce: options.coerce ?? true };
}

/**
 * Read one trimmed, non-empty wire scalar. Without `coerce` (a
 * typed field) the text stays text for the cast step, except the
 * `null` literal (any case), which stays the null check on every
 * type, a string one included.
 */
/**
 * A normalized wire value: a scalar, or a `BigInt` or (on a typed
 * field) a `Date` an object input carried (the URL never does), kept
 * as given for the cast.
 */
type WireScalar = Scalar | bigint | Date;

function readScalar(input: string, options: ValueOptions) : Scalar {
    if (options.coerce) {
        return parseFilterScalar(input);
    }

    if (isNullLiteral(input)) {
        return null;
    }

    return input;
}

/**
 * G2 — value-shape normalization: scalar coercion plus the
 * comma-split array convention, flattening and the frozen
 * falsy-filter quirk (drops ''/NaN, keeps 0/0n/false/null). Without
 * `coerce` (a typed field) wire text stays text and a boolean becomes
 * its text (see {@link readScalar} for null); a number, a `BigInt` and
 * a `Date` an object input carries stay as they are, so the cast
 * refuses a number that already lost digits instead of reading its
 * rounded text.
 *
 * @param input
 * @param options
 */
function normalizeFilterValue(input: unknown, options: ValueOptions) : WireScalar | WireScalar[] {
    if (typeof input === 'string') {
        const trimmed = input.trim();

        if (trimmed.length === 0) {
            return trimmed;
        }

        const parts = trimmed.split(',');

        if (parts.length > 1) {
            return normalizeFilterValue(parts, options);
        }

        return readScalar(trimmed, options);
    }

    if (typeof input === 'number') {
        // a typed field hands the number itself to the cast, which
        // refuses one past the safe integer magnitude: as text it
        // would read as the integer it was rounded to.
        return input;
    }

    if (typeof input === 'bigint') {
        return input;
    }

    if (input instanceof Date && !options.coerce) {
        // the cast of a typed field reads a `Date` (a `date` or a
        // `date-time` field) or refuses it.
        return input;
    }

    if (typeof input === 'boolean') {
        return options.coerce ? input : `${input}`;
    }

    if (Array.isArray(input)) {
        const output : WireScalar[] = [];

        for (const element of input) {
            const temp = normalizeFilterValue(element, options);

            if (Array.isArray(temp)) {
                output.push(...temp);
            } else {
                output.push(temp);
            }
        }

        return output
            .filter((n) => n === 0 || n === 0n || n === false || n === null || !!n);
    }

    if (typeof input === 'undefined' || input === null) {
        return null;
    }

    throw FiltersParseError.syntaxInvalid('the wire value could not be normalized');
}

/**
 * Decode one already-normalized wire token: the negation modifier
 * phase (G4) followed by the first-match row scan (G5). Raw rows
 * keep their inner text verbatim; coerced rows re-normalize it.
 * Total over strings — the eq row (empty markers) matches every
 * residual token.
 */
function decodeToken(input: string, options: ValueOptions) : FilterWireCondition {
    let token = input;
    let negated = false;

    if (token.substring(0, FILTER_WIRE_NEGATION.length) === FILTER_WIRE_NEGATION) {
        token = token.substring(FILTER_WIRE_NEGATION.length);
        negated = true;
    }

    for (const [operator, spec] of ROWS) {
        if (
            token.substring(0, spec.prefix.length) !== spec.prefix ||
            token.substring(token.length - spec.suffix.length) !== spec.suffix
        ) {
            continue;
        }

        // Intentionally String.prototype.substring: its argument swap
        // decodes the degenerate token '~' as contains '~' — frozen
        // v1 wire behavior, pinned in the wire spec.
        const inner = token.substring(spec.prefix.length, token.length - spec.suffix.length);

        // G4: '!' binds only to rows with a complement twin in core's
        // semantics; elsewhere it is silently discarded ('!<5' → lt 5).
        const twin = negated ? COMPLEMENT_OF[operator] : undefined;

        return {
            operator: twin ?? operator,
            value: spec.value === 'raw' ? inner : normalizeFilterValue(inner, options),
        };
    }

    /* v8 ignore next 2 -- unreachable: the eq row matches every token. */
    throw FiltersParseError.syntaxInvalid('the wire value could not be normalized');
}

/**
 * Decode a complete simple-dialect wire value (string, number,
 * boolean, or qs-produced array) into the condition it expresses.
 * Applies
 * value-shape normalization first (commas beat markers), then the
 * membership lifting (G3): an array decodes as in, lifted to nin
 * when its first element carries the negation modifier — later
 * elements are never marker-stripped. Never throws: unusable input
 * yields a failure verdict so the caller decides drop vs. throw.
 *
 * @param input
 * @param options
 */
export function decodeFilterWireValue(
    input: unknown,
    options: FilterWireValueOptions = {},
) : FilterWireDecodeResult {
    const normalized = normalizeOptions(options);

    let value : WireScalar | WireScalar[];

    try {
        value = normalizeFilterValue(input, normalized);
    } catch {
        return { success: false, code: FilterWireDecodeFailure.VALUE_INVALID };
    }

    let condition : FilterWireCondition;

    if (Array.isArray(value)) {
        // G3: membership is a value shape, not a marker.
        const [first, ...rest] = value;
        let lifted : FilterWireCondition | undefined;

        if (typeof first === 'string') {
            const parsed = decodeToken(first, normalized);

            if (parsed.operator === FilterFieldOperator.NOT_EQUAL) {
                lifted = {
                    operator: FilterFieldOperator.NOT_IN,
                    value: [parsed.value, ...rest],
                };
            }
        }

        condition = lifted ?? { operator: FilterFieldOperator.IN, value };
    } else if (typeof value !== 'string') {
        condition = { operator: FilterFieldOperator.EQUAL, value };
    } else {
        condition = decodeToken(value, normalized);
    }

    // The empty-value policy: a non-array condition value decoding
    // to the empty string ('', '!', '<=', '~~') expresses nothing —
    // previously a post-check inside SimpleFiltersParser.
    if (
        !Array.isArray(condition.value) &&
        typeof condition.value === 'string' &&
        condition.value.length === 0
    ) {
        return { success: false, code: FilterWireDecodeFailure.VALUE_EMPTY };
    }

    return { success: true, condition };
}

/**
 * Serialize a bare (marker-free) value to its wire text — the
 * inverse of value normalization modulo scalar type ('5' → 5).
 * Values whose wire form would decode to a different condition are
 * rejected: comma-containing strings (an EQ would decode as IN),
 * empty strings and empty arrays (the condition would be dropped),
 * strings with leading or trailing whitespace (the decoder trims),
 * and, without `coerce` (a typed field), the text 'null', which
 * would decode as the null check.
 */
function serializeBareValue(input: unknown, options: ValueOptions) : string {
    if (typeof input === 'string') {
        if (input.includes(',')) {
            throw AdapterError.featureUnsupported('filters:value:comma');
        }

        if (input.trim().length === 0) {
            throw AdapterError.featureUnsupported('filters:value:empty');
        }

        // the decoder trims every scalar, a list element included.
        if (input.trim() !== input) {
            throw AdapterError.featureUnsupported('filters:value:whitespace');
        }

        // a typed field reads the `null` literal as the null check
        // (an untyped one normalizes it to null on purpose).
        if (!options.coerce && isNullLiteral(input)) {
            throw AdapterError.featureUnsupported('filters:value:null-text');
        }

        return input;
    }

    if (
        typeof input === 'undefined' ||
        input === null
    ) {
        return 'null';
    }

    if (typeof input === 'number') {
        return `${input}`;
    }

    if (typeof input === 'bigint') {
        // an untyped field reads the digits back as a number, which
        // keeps them only within the safe integer magnitude.
        if (options.coerce && !Number.isSafeInteger(Number(input))) {
            throw AdapterError.featureUnsupported('filters:value:number');
        }

        return `${input}`;
    }

    if (typeof input === 'boolean') {
        return input ? 'true' : 'false';
    }

    if (input instanceof Date) {
        // the ISO string, which a `date` or `date-time` field reads
        // back as the same instant.
        if (Number.isNaN(input.getTime())) {
            throw AdapterError.featureUnsupported('filters:value:date');
        }

        return input.toISOString();
    }

    if (Array.isArray(input)) {
        if (input.length === 0) {
            throw AdapterError.featureUnsupported('filters:value:empty');
        }

        return input
            .map((el) => serializeBareValue(el, options))
            .join(',');
    }

    throw AdapterError.featureUnsupported('filters:value:type');
}

/**
 * Raw-row (LIKE family) inner text travels verbatim — the decoder
 * applies no scalar coercion and no comma-splitting to it. Strings
 * pass through unchanged; everything else uses the scalar wire form.
 */
function serializeRawText(input: unknown, options: ValueOptions) : string {
    if (typeof input === 'string') {
        if (input.length === 0) {
            // decodes to an empty match text, which the parser drops.
            throw AdapterError.featureUnsupported('filters:value:empty');
        }

        return input;
    }

    return serializeBareValue(input, options);
}

/**
 * Resolve the row (and negation flag) that spells an operator:
 * its own row, its complement's row behind the negation modifier,
 * or — for the membership shape (G3) — the equality row.
 */
function resolveEncodeRow(operator: string) : {
    spec: FilterWireMarkerSpec,
    negated: boolean,
} {
    const rows = FILTER_WIRE_SPEC as Record<string, FilterWireMarkerSpec | undefined>;

    const direct = rows[operator];

    if (direct) {
        return { spec: direct, negated: false };
    }

    const semantics = FILTER_OPERATOR_SEMANTICS[
        operator as keyof typeof FILTER_OPERATOR_SEMANTICS
    ] as { complementOf?: `${FilterFieldOperator}` } | undefined;

    if (semantics && semantics.complementOf) {
        const positive = rows[semantics.complementOf];

        if (positive) {
            return { spec: positive, negated: true };
        }
    }

    if (operator === FilterFieldOperator.IN) {
        return { spec: FILTER_WIRE_SPEC.eq, negated: false };
    }

    if (operator === FilterFieldOperator.NOT_IN) {
        return { spec: FILTER_WIRE_SPEC.eq, negated: true };
    }

    // regex, mod, size, exists, elemMatch — no simple-dialect wire
    // syntax; they would decode as plain equality.
    throw AdapterError.operatorUnsupported(operator);
}

/**
 * G6 — subset law, enforced pointwise: the grammar has no escaping,
 * so collisions are value-content-induced (an EQUAL on 'foo~' would
 * re-decode as STARTS_WITH 'foo'). Every emitted token is re-decoded
 * through the module's own decoder and must yield the operator it
 * came from — modulo the membership-singleton equivalence: a scalar
 * list decodes as eq/ne and is lifted to in/nin by the shape rule.
 */
function verifyRoundTrip(
    condition: FilterWireEncodeInput,
    wire: string,
    options: FilterWireValueOptions,
) : string {
    const decoded = decodeFilterWireValue(wire, options);

    let matches = decoded.success &&
        decoded.condition.operator === condition.operator;

    if (!matches && decoded.success && condition.operator === FilterFieldOperator.IN) {
        matches = decoded.condition.operator === FilterFieldOperator.EQUAL;
    }

    if (!matches && decoded.success && condition.operator === FilterFieldOperator.NOT_IN) {
        matches = decoded.condition.operator === FilterFieldOperator.NOT_EQUAL;
    }

    if (!matches) {
        throw AdapterError.featureUnsupported(
            `filters:value:${condition.field ?? condition.operator}`,
        );
    }

    return wire;
}

/**
 * Encode a condition to its simple-dialect wire token. The subset
 * law is unconditional, so failures always throw typed errors:
 * AdapterError.operatorUnsupported for operators without a wire
 * spelling, AdapterError.featureUnsupported for inexpressible
 * values (commas, empties, marker collisions). `field` is optional
 * error-message context only — it never reaches the wire.
 * `coerce: false` (a typed field) encodes for a decoder reading
 * with the same option.
 *
 * @param condition
 * @param options
 */
export function encodeFilterWireValue(
    condition: FilterWireEncodeInput,
    options: FilterWireValueOptions = {},
) : string {
    const normalized = normalizeOptions(options);
    const target = resolveEncodeRow(condition.operator);

    const body = target.spec.value === 'raw' ?
        serializeRawText(condition.value, normalized) :
        serializeBareValue(condition.value, normalized);

    const wire = (target.negated ? FILTER_WIRE_NEGATION : '') +
        target.spec.prefix + body + target.spec.suffix;

    // the decoder trims the whole token first: raw (LIKE) text at
    // an edge of the token would lose its whitespace.
    if (wire.trim() !== wire) {
        throw AdapterError.featureUnsupported('filters:value:whitespace');
    }

    return verifyRoundTrip(condition, wire, normalized);
}
