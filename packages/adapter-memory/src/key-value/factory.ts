/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { FiltersVisitor } from '../parameter/filters/module';
import { MemoryKeyValueRegistry } from './module';
import type { MemoryKeyValueSource } from './types';

/**
 * The registry of `sources`, their row conditions compiled by the
 * memory plan interpreter, case-sensitively (server-authored).
 * Undefined without sources.
 */
export function createKeyValueRegistry(
    sources: MemoryKeyValueSource[] | undefined,
) : MemoryKeyValueRegistry | undefined {
    if (!sources || sources.length === 0) {
        return undefined;
    }

    const visitor = new FiltersVisitor({ caseSensitive: true });

    return new MemoryKeyValueRegistry(sources, (condition) => visitor.compile(condition));
}
