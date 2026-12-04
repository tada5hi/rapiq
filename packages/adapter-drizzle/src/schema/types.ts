/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DrizzleKeyValueSource } from '../key-value';

export type AssertSchemaMatchesTableOptions = {
    /**
     * The key-value sources of the adapter: the names and key-value
     * relations those of the table serve are accepted. One global
     * list serves every schema; sources of other tables are ignored.
     */
    keyValueSources?: DrizzleKeyValueSource[],
};
