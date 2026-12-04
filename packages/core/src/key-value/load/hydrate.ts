/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { MaybeAsync, ObjectLiteral } from '../../types';
import { isPromiseLike } from '../../utils';
import { gateKeyValueSelection } from '../gate';
import type { IKeyValueSourceRegistry, KeyValueRowReader, KeyValueSelection } from '../registry';
import { collectScopeRecords } from '../scope';
import type { KeyValueSource } from '../types';
import type { KeyValueHydrateOptions } from './types';

/**
 * The rows read off an entity are its own: one parent token for the
 * entity and its rows.
 */
const PARENT = Symbol('parent');

/**
 * Mount the loaded rows of each selection onto the records of its
 * scope (`collectScopeRecords()` from the root `records`), in place:
 * the rows of each entity are read through `options.rowsOf`, a
 * whole-map read runs through its key gate first
 * (`gateKeyValueSelection()`), and a requested name without a row
 * mounts `null` (`IKeyValueSourceRegistry.mount`).
 *
 * Synchronous unless a key gate answers with a Promise: then the
 * answer is a Promise settling once every selection is mounted.
 *
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export function hydrateKeyValueSelections<T extends KeyValueSource = KeyValueSource>(
    registry: Pick<IKeyValueSourceRegistry<T>, 'mount'>,
    records: ObjectLiteral[],
    selections: KeyValueSelection<T>[],
    options: KeyValueHydrateOptions<T>,
) : MaybeAsync<void> {
    const pending : PromiseLike<void>[] = [];

    for (const selection of selections) {
        const { source } = selection;
        const entities = collectScopeRecords(records, selection.scope);
        const rowsByEntity = new Map<ObjectLiteral, ObjectLiteral[]>();
        const rows = new Set<ObjectLiteral>();

        for (const entity of entities) {
            const list = options.rowsOf(source, entity);

            rowsByEntity.set(entity, list);
            list.forEach((row) => rows.add(row));
        }

        const reader : KeyValueRowReader = {
            parentOf: () => PARENT,
            parentOfRow: () => PARENT,
            nameOfRow: (row) => options.nameOf(source, row),
        };

        const finish = (gated: KeyValueSelection<T>) => {
            for (const entity of entities) {
                registry.mount([entity], gated, rowsByEntity.get(entity) || [], reader);
            }

            if (options.mounted) {
                options.mounted(selection, entities);
            }
        };

        const gated = gateKeyValueSelection(selection, [...rows], reader.nameOfRow);

        if (isPromiseLike(gated)) {
            pending.push(Promise.resolve(gated).then(finish));

            continue;
        }

        finish(gated);
    }

    if (pending.length > 0) {
        return Promise.all(pending).then(() => undefined);
    }

    return undefined;
}
