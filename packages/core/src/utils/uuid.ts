/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * Exactly the spellings postgres' `uuid_in` reads: 32 hex digits, a
 * hyphen optional after any group of four, the whole optionally in
 * one pair of braces.
 */
const UUID_INPUT = /^(?:\{[0-9a-f]{4}(?:-?[0-9a-f]{4}){7}\}|[0-9a-f]{4}(?:-?[0-9a-f]{4}){7})$/i;

/**
 * Spell a uuid in the canonical form postgres outputs and typeorm
 * generates (hyphenated, lowercase), or `undefined` when `input` is
 * no uuid spelling postgres accepts (either case, braced, hyphen-less).
 *
 * @experimental
 */
export function toCanonicalUuid(input: string) : string | undefined {
    if (!UUID_INPUT.test(input)) {
        return undefined;
    }

    const hex = input.replace(/[{}-]/g, '').toLowerCase();

    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
