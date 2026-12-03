/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { MaybeAsync, ObjectLiteral } from '@rapiq/core';
import type { KeyValueSelection } from '../registry';
import type { KeyValueTableBase } from '../table';

/**
 * Run the names a whole-map read loaded through the selection's deferred
 * key gate (`KeyValueSelection.validateKeys`), as query keys
 * (`<relation>.<name>`), and answer with the selection narrowed to the
 * kept names, ready for the mount. A selection without a gate comes
 * back unchanged. The answer is synchronous unless the gate answers
 * with a Promise.
 *
 * @experimental
 */
export function gateKeyValueSelection<T extends KeyValueTableBase = KeyValueTableBase>(
    selection: KeyValueSelection<T>,
    rows: ObjectLiteral[],
    nameOfRow: (row: ObjectLiteral) => unknown,
) : MaybeAsync<KeyValueSelection<T>> {
    const { validateKeys } = selection;
    const { relation } = selection.table.mount;

    if (!validateKeys || selection.names || typeof relation === 'undefined') {
        return selection;
    }

    const prefix = `${relation}.`;
    const excluded = new Set(selection.excluded || []);
    const keys = new Set<string>();

    for (const row of rows) {
        const name = nameOfRow(row);

        if (typeof name === 'string' && !excluded.has(name)) {
            keys.add(prefix + name);
        }
    }

    const narrow = (kept: string[]) : KeyValueSelection<T> => {
        const names = new Set<string>();

        for (const key of kept) {
            if (key.startsWith(prefix) && keys.has(key)) {
                names.add(key.substring(prefix.length));
            }
        }

        return { table: selection.table, names: [...names] };
    };

    if (keys.size === 0) {
        return narrow([]);
    }

    const kept = validateKeys([...keys]);

    if (isPromiseLike(kept)) {
        return Promise.resolve(kept).then(narrow);
    }

    return narrow(kept);
}

function isPromiseLike(input: unknown) : input is PromiseLike<string[]> {
    return input !== null &&
        typeof input === 'object' &&
        typeof (input as { then?: unknown }).then === 'function';
}
