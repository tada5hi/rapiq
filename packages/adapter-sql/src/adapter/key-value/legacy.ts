/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueSelection } from '@rapiq/adapter-kit';
import type { KeyValueGate, MaybeAsync, ObjectLiteral } from '@rapiq/core';
import { composeKeyValueGates, isPromiseLike } from '@rapiq/core';
import type { KeyValueRelationRead, KeyValueRelationSelection } from './types';

/*
 * The deferred check of an included key-value relation
 * (`Relation.keyValueGate`, bound by the parser for `relations.keyValue`)
 * runs on the keys a whole read of the relation loaded. It is the one
 * asynchronous step of a mount, and is removed together with
 * `relations.keyValue`.
 */

/**
 * Attach the deferred checks of the whole reads of `prefix` in the
 * selection's scope (composed when there are several) to a selection
 * reading every row.
 *
 * @internal
 */
export function attachKeyValueGate(
    selection: KeyValueSelection,
    prefix: string | undefined,
    keys: KeyValueRelationRead[],
) : KeyValueRelationSelection {
    if (selection.names || typeof prefix === 'undefined') {
        return selection;
    }

    let keyValueGate : KeyValueGate | undefined;

    for (const key of keys) {
        if (key.scope === selection.scope && !key.exclude && key.name === prefix) {
            keyValueGate = composeKeyValueGates(keyValueGate, key.keyValueGate);
        }
    }

    return keyValueGate ? { ...selection, keyValueGate } : selection;
}

/**
 * Run the names a whole read loaded through its deferred check and
 * answer with the selection narrowed to the kept names. A selection
 * without one comes back unchanged. The answer is synchronous unless the
 * check answers with a Promise.
 *
 * @internal
 */
export function narrowKeyValueSelection(
    selection: KeyValueRelationSelection,
    rows: ObjectLiteral[],
    nameOfRow: (row: ObjectLiteral) => unknown,
) : MaybeAsync<KeyValueSelection> {
    const { keyValueGate } = selection;

    if (!keyValueGate || selection.names) {
        return selection;
    }

    const excluded = new Set(selection.excluded || []);
    const loaded = new Set<string>();

    for (const row of rows) {
        const name = nameOfRow(row);

        if (typeof name === 'string' && !excluded.has(name)) {
            loaded.add(name);
        }
    }

    const narrow = (kept: string[]) : KeyValueSelection => ({
        scope: selection.scope,
        names: [...new Set(kept.filter((name) => loaded.has(name)))],
    });

    if (loaded.size === 0) {
        return narrow([]);
    }

    const kept = keyValueGate([...loaded]);

    if (isPromiseLike<string[]>(kept)) {
        return Promise.resolve(kept).then(narrow);
    }

    return narrow(kept);
}
