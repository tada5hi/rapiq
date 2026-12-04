/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { KeyValueSourceRegistry } from '@rapiq/core';
import type { SqlKeyValueSource } from './types';

/**
 * The key-value sources of an adapter, each owned by the relation
 * paths it lists.
 *
 * @internal
 */
export function createKeyValueSourceRegistry<T extends SqlKeyValueSource>(
    sources: T[],
) : KeyValueSourceRegistry<T> {
    return new KeyValueSourceRegistry(sources, { ownersOf: (item) => item.paths ?? [''] });
}
