/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

export function isPropertyNameValid(input: string): boolean {
    return /^[a-zA-Z_][a-zA-Z0-9_]*$/gu.test(input);
}

/**
 * A segment of a free-form key: a key that is data (bound as a parameter,
 * a key of a mounted map, a key below a wildcard allow-list entry), never
 * an identifier, so it takes a leading digit and an inner `-` or `:`
 * (`app-theme`, `2fa`, `oidc:sub`). It neither starts nor ends with
 * either: a leading `-` is the fields exclusion operator, and the
 * expression dialect's tokenizer accepts the same grammar.
 */
const FREE_FORM_KEY_SEGMENT_REGEX = /^[a-zA-Z0-9_](?:[a-zA-Z0-9_:-]*[a-zA-Z0-9_])?$/u;

/**
 * Whether `input` is a valid segment of a free-form key
 * ({@link FREE_FORM_KEY_SEGMENT_REGEX}). Reserved names are checked apart,
 * by {@link isReservedPropertyName}.
 */
export function isFreeFormKeySegmentValid(input: string): boolean {
    return FREE_FORM_KEY_SEGMENT_REGEX.test(input);
}

/**
 * Relation names may contain digits and dashes (unlike attribute names).
 */
const RELATION_NAME_REGEX = /^[a-zA-Z0-9_-]+([.]*[a-zA-Z0-9_-])*$/u;

/**
 * Whether `input` follows the relation name grammar: letters, digits,
 * underscores and dashes, dot-separated for a relation path.
 */
export function isRelationNameValid(input: string): boolean {
    return RELATION_NAME_REGEX.test(input);
}

/**
 * Names a call identifier (a group column, a function name, a slot
 * column) must not take: each becomes a row or record key, where these
 * three reach the prototype instead of an own property.
 */
const CALL_IDENTIFIER_RESERVED = ['__proto__', 'constructor', 'prototype'];

/**
 * Whether `input` is one of the names that reach the prototype instead
 * of an own property when used as an object key (`__proto__`,
 * `constructor`, `prototype`). Free-form names that become record or
 * map keys (call identifiers, keys of a key-value relation) must not take one.
 */
export function isReservedPropertyName(input: string): boolean {
    return CALL_IDENTIFIER_RESERVED.includes(input);
}

/**
 * A valid property name that is not reserved and carries a letter or
 * digit, for groups and aggregates identifiers only: an underscore-only
 * argument would vanish from a camel-cased aggregate key (`count(_)`
 * would read as `count`). Other parameters keep {@link isPropertyNameValid}.
 */
export function isCallIdentifierValid(input: string): boolean {
    return isPropertyNameValid(input) &&
        /[a-zA-Z0-9]/.test(input) &&
        !isReservedPropertyName(input);
}
