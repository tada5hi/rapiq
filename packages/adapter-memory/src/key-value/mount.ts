/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IField, IRelation, ObjectLiteral } from '@rapiq/core';
import {
    AdapterError,
    hydrateKeyValueSelections,
    isObject,
    isPromiseLike,
    isPropertySet,
    selectKeyValueLoads,
} from '@rapiq/core';
import type { MemoryKeyValueRegistry } from './module';
import type { KeyValueMounter } from './types';

type CloneNode = Map<string, CloneNode>;

/**
 * Shallow-copy `input` along the paths of `node`: objects keep their
 * prototype, arrays are copied element-wise, anything else is kept.
 */
function cloneAlong(input: unknown, node: CloneNode) : unknown {
    if (Array.isArray(input)) {
        return input.map((element) => cloneAlong(element, node));
    }

    if (!isObject(input)) {
        return input;
    }

    const output = Object.assign(Object.create(Object.getPrototypeOf(input)), input) as ObjectLiteral;

    node.forEach((child, segment) => {
        if (isPropertySet(output, segment)) {
            output[segment] = cloneAlong(output[segment], child);
        }
    });

    return output;
}

/**
 * Compile the key-value loads of a query into a mounter, undefined when
 * the query loads nothing.
 */
export function createKeyValueMounter<T = ObjectLiteral>(
    registry: MemoryKeyValueRegistry,
    fields: IField[],
    relations: IRelation[],
) : KeyValueMounter<T> | undefined {
    const selections = selectKeyValueLoads(registry, fields, { relations });

    if (selections.length === 0) {
        return undefined;
    }

    const root : CloneNode = new Map();

    for (const selection of selections) {
        let node = root;

        if (selection.scope.length === 0) {
            continue;
        }

        for (const segment of selection.scope.split('.')) {
            let child = node.get(segment);

            if (!child) {
                child = new Map();
                node.set(segment, child);
            }

            node = child;
        }
    }

    const hydrate = (records: T[]) => hydrateKeyValueSelections(registry, records as ObjectLiteral[], selections, {
        rowsOf: (source, entity) => registry.rowsOf(source, entity),
        nameOf: (source, row) => registry.nameOf(source, row),
    });

    return {
        mount(records) {
            const output = records.map((record) => cloneAlong(record, root) as T);
            const pending = hydrate(output);

            if (isPromiseLike(pending)) {
                void Promise.resolve(pending).catch(() => undefined);

                throw AdapterError.featureUnsupported('relations:key-value-async-gate');
            }

            return output;
        },
        async mountAsync(records) {
            const output = records.map((record) => cloneAlong(record, root) as T);

            await hydrate(output);

            return output;
        },
    };
}
