/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaError } from '../errors';
import { getWildcardPrefix, isWildcardPrefixValid } from '../utils';

const WILDCARD_CHARACTER = '*';

/**
 * Refuse a wildcard entry of a schema list at definition time. In an
 * allow-list the entry must read `'<prefix>.*'`, the prefix one valid,
 * non-reserved property name: any other entry holding a `*` (`'*'`,
 * `'.*'`, `'attributes.**'`, `'attributes.*.x'`) is refused rather than
 * read as a literal key. A list naming keys rather than admitting them
 * (a `default`) takes no wildcard at all: `forbidden` gives the reason.
 */
export function assertWildcardEntries(
    list: readonly string[] | undefined,
    options: { forbidden?: string } = {},
) : void {
    if (!list) {
        return;
    }

    for (const entry of list) {
        if (!entry.includes(WILDCARD_CHARACTER)) {
            continue;
        }

        if (options.forbidden) {
            throw SchemaError.wildcardInvalid(entry, options.forbidden);
        }

        const prefix = getWildcardPrefix(entry);

        if (typeof prefix === 'undefined') {
            throw SchemaError.wildcardInvalid(entry, 'a wildcard is written \'<prefix>.*\', the * being its last segment');
        }

        if (!isWildcardPrefixValid(prefix)) {
            throw SchemaError.wildcardInvalid(entry, 'the prefix must be one valid property name');
        }
    }
}
