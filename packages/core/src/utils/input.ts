/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '../types';
import { isPropertySet } from './object';

/**
 * Spellings that are not input keys but are close enough to be typed
 * by accident: the URL wire names (`filter`, `page`, `include`) and
 * obvious singulars. A mistyped key would otherwise be dropped, and a
 * dropped filter means unfiltered data rather than no data.
 */
const INPUT_KEY_SUGGESTIONS : Record<string, string> = {
    field: 'fields',
    filter: 'filters',
    include: 'relations',
    limit: 'pagination',
    offset: 'pagination',
    page: 'pagination',
    relation: 'relations',
};

export function suggestInputKey(key: string) : string | undefined {
    return INPUT_KEY_SUGGESTIONS[key];
}

/**
 * Reject any top-level key the surface does not understand. Only for
 * developer-authored input (build input, schema options), never for
 * client input: a decoded URL legitimately carries unrelated keys.
 */
export function assertKnownInputKeys(
    input: ObjectLiteral,
    known: string[],
    createError: (key: string, suggestion?: string) => Error,
) : void {
    const keys = Object.keys(input);

    for (const key of keys) {
        if (!known.includes(key)) {
            throw createError(key, suggestInputKey(key));
        }
    }
}

/**
 * Read a canonical key or its deprecated alias. Supplying both with a
 * defined value each is a caller mistake, never a merge: the two spell
 * one parameter, and picking a winner would silently drop the other.
 * An `undefined` side (including one that is present but unset, e.g.
 * `{ sorts: undefined }` from a spread migration wrapper) never
 * triggers the ambiguity check, since there is nothing to drop.
 *
 * Presence is still checked as an OWN property (`isPropertySet`), not a
 * bare `typeof` read: a bare read walks the prototype chain, so an
 * array input would see `Array.prototype.sort` as a "defined" alias.
 */
export function resolveAliasedKey(
    input: ObjectLiteral,
    canonical: string,
    alias: string,
    createError: (canonical: string, alias: string) => Error,
) : unknown {
    const hasCanonical = isPropertySet(input, canonical) && typeof input[canonical] !== 'undefined';
    const hasAlias = isPropertySet(input, alias) && typeof input[alias] !== 'undefined';

    if (hasCanonical && hasAlias) {
        throw createError(canonical, alias);
    }

    if (hasCanonical) {
        return input[canonical];
    }

    if (hasAlias) {
        return input[alias];
    }

    return undefined;
}

/**
 * Whether a parameter input carries no entries. Empty are: an absent
 * input (`undefined`), a blank string (`''` or whitespace only), an
 * empty array, and an array whose entries are all blank strings (a
 * query string `name[]=` reads as `['']`). Any other value is not
 * empty, `null` and `{}` included: the parameter parser judges them.
 */
export function isEmptyParameterInput(input: unknown) : boolean {
    if (typeof input === 'undefined') {
        return true;
    }

    if (typeof input === 'string') {
        return input.trim() === '';
    }

    if (Array.isArray(input)) {
        return input.every((entry) => isEmptyParameterInput(entry));
    }

    return false;
}
