/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { toIssuePath } from './key';
import { isFreeFormKeySegmentValid, isPropertyNameValid, isReservedPropertyName } from './property-name';

/**
 * The suffix marking an allow-list entry as a wildcard: `'<prefix>.*'`
 * admits every key below `<prefix>`.
 */
export const WILDCARD_SUFFIX = '.*';

/**
 * Whether the allow-list entry `input` is a wildcard (`'<prefix>.*'`).
 */
export function isWildcardKey(input: string) : boolean {
    return input.length > WILDCARD_SUFFIX.length &&
        input.endsWith(WILDCARD_SUFFIX);
}

/**
 * The prefix of the wildcard entry `input` (`'attributes.*'` -> `'attributes'`),
 * `undefined` for an entry that is no wildcard.
 */
export function getWildcardPrefix(input: string) : string | undefined {
    if (!isWildcardKey(input)) {
        return undefined;
    }

    return input.substring(0, input.length - WILDCARD_SUFFIX.length);
}

/**
 * Whether the wildcard prefix `input` is well-formed: one valid,
 * non-reserved property name. A dotted prefix would be split into a
 * relation path by every dialect that groups keys by their head.
 */
export function isWildcardPrefixValid(input: string) : boolean {
    return isPropertyNameValid(input) && !isReservedPropertyName(input);
}

/**
 * Whether `input` is a valid free-form key: one or more dot-separated
 * segments, each a valid free-form key segment
 * ({@link isFreeFormKeySegmentValid}) that is not reserved
 * (`__proto__`, `constructor`, `prototype`). The segments must span the
 * whole input, one separator apart: the split drops an empty segment
 * (`a..b`, `a.`) and unescapes an escaped dot, either leaving the input
 * longer. A numeric segment (`tags.0`) is a key like any other.
 */
export function isFreeFormKeyValid(input: string) : boolean {
    if (input.length === 0) {
        return false;
    }

    const segments = toIssuePath(input);

    if (segments.length === 0) {
        return false;
    }

    const invalid = segments.some(
        (segment) => !isFreeFormKeySegmentValid(segment) || isReservedPropertyName(segment),
    );

    const length = segments.reduce((sum, segment) => sum + segment.length, segments.length - 1);

    return !invalid && length === input.length;
}

/**
 * Match `name` against the wildcard entries of an allow-list: the
 * declared `prefix` it starts with (`'attributes.*'` matches
 * `attributes.app.theme`) and the `key` after it, dots included
 * (`app.theme`). The key is not validated here: it may be empty
 * (`attributes.`), which the resolver refuses. `undefined` when no
 * wildcard entry covers `name`.
 */
export function matchWildcard(
    list: readonly string[],
    name: string,
) : { prefix: string, key: string } | undefined {
    for (const entry of list) {
        const prefix = getWildcardPrefix(entry);

        if (
            typeof prefix === 'undefined' ||
            !name.startsWith(`${prefix}.`)
        ) {
            continue;
        }

        return { prefix, key: name.substring(prefix.length + 1) };
    }

    return undefined;
}

/**
 * Whether an allow-list declares `name` as a wildcard prefix
 * (`'attributes.*'` for `attributes`): a whole-prefix read.
 */
export function isWildcardPrefixOf(list: readonly string[], name: string) : boolean {
    return list.includes(`${name}${WILDCARD_SUFFIX}`);
}
