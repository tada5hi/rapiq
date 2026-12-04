/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import {
    KeyValueSourceRegistry,
    isObject,
    isPropertySet,
    normalizeKeyValueParent,
} from '@rapiq/core';
import type { Predicate } from '../types';
import type { MemoryKeyValueSource } from './types';

function readProperty(input: ObjectLiteral, key: string) : unknown {
    return isPropertySet(input, key) ? input[key] : undefined;
}

/**
 * The key-value sources of a compiled query: the core registry (each
 * source owned by the relation paths it lists) for resolution,
 * selection and mounting, plus the rows of each source grouped by
 * parent id, restricted to the rows its `condition` admits.
 *
 * @experimental for adapter authors (a `FiltersCompiler` subclass);
 * may change in a minor release.
 */
export class MemoryKeyValueRegistry extends KeyValueSourceRegistry<MemoryKeyValueSource> {
    protected compile : (condition: ICondition) => Predicate;

    protected indexes : Map<MemoryKeyValueSource, Map<unknown, ObjectLiteral[]>>;

    /**
     * @param items the sources.
     * @param compile compiles a server-authored condition on a row
     * (case-sensitive), for the source and operand conditions.
     */
    constructor(items: MemoryKeyValueSource[], compile: (condition: ICondition) => Predicate) {
        super(items, { ownersOf: (item) => item.paths ?? [''] });

        this.compile = compile;
        this.indexes = new Map();

        for (const item of items) {
            const admits = item.condition ? compile(item.condition) : undefined;
            const index = new Map<unknown, ObjectLiteral[]>();

            for (const row of item.rows) {
                if (!isObject(row) || (admits && !admits(row))) {
                    continue;
                }

                const parent = readProperty(row, item.foreignKey);

                // a row without a parent matches none, as `fk = id` in SQL.
                if (parent === null || typeof parent === 'undefined') {
                    continue;
                }

                const key = normalizeKeyValueParent(parent);
                const list = index.get(key);

                if (list) {
                    list.push(row);
                } else {
                    index.set(key, [row]);
                }
            }

            this.indexes.set(item, index);
        }
    }

    compileCondition(condition: ICondition) : Predicate {
        return this.compile(condition);
    }

    /**
     * The rows of `source` hanging off `entity` (none for a missing
     * entity or a parent key without a value).
     */
    rowsOf(source: MemoryKeyValueSource, entity: unknown) : ObjectLiteral[] {
        if (!isObject(entity)) {
            return [];
        }

        const parent = readProperty(entity, source.parentKey || 'id');

        if (parent === null || typeof parent === 'undefined') {
            return [];
        }

        return this.indexes.get(source)?.get(normalizeKeyValueParent(parent)) || [];
    }

    /**
     * The stored name of a row of `source`.
     */
    nameOf(source: MemoryKeyValueSource, row: ObjectLiteral) : string {
        return String(readProperty(row, source.keyColumn || 'name'));
    }
}
