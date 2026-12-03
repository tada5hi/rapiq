/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import { FiltersVisitor } from '../../../visitor';
import type { IFiltersAdapter } from '../../filters';
import { gateKeyValueSelection } from './gate';
import { readKeyValueParent, stripKeyValueParent } from './parent';
import type { IKeyValueTableRegistry, KeyValueSelection } from '../registry';
import type { KeyValueTableBase } from '../table';
import type { KeyValueLoader } from './types';

/**
 * The parent keys the loaders of one execute() share.
 */
type KeyValueLoadParents = {
    /**
     * Parent keys appended to the selection for the loads only; the
     * last merge removes them from each record.
     */
    appended: string[],
    /**
     * Loaders that have not merged yet.
     */
    pending: number,
    /**
     * Parent keys already removed from a record: a repeated merge
     * still finds a record's parent after the key was dropped.
     */
    dropped: WeakMap<ObjectLiteral, ObjectLiteral>,
};

/**
 * The loaders of one execute(), one per selection. `appended` lists the
 * parent keys the adapter added to the root selection only for the
 * loads: the last merge of the set removes them from each record, in
 * whatever order the loaders run.
 *
 * @experimental
 */
export function createKeyValueLoaders<T extends KeyValueTableBase = KeyValueTableBase>(
    registry: IKeyValueTableRegistry<T>,
    selections: KeyValueSelection<T>[],
    appended: string[],
) : KeyValueLoader<T>[] {
    const parents : KeyValueLoadParents = {
        appended: [...appended],
        pending: selections.length,
        dropped: new WeakMap<ObjectLiteral, ObjectLiteral>(),
    };

    return selections.map((selection) => createKeyValueLoader(registry, selection, parents));
}

function createKeyValueLoader<T extends KeyValueTableBase>(
    registry: IKeyValueTableRegistry<T>,
    selection: KeyValueSelection<T>,
    parents: KeyValueLoadParents,
) : KeyValueLoader<T> {
    const { table } = selection;
    const parentKey = table.parentKey || 'id';
    const keyColumn = table.keyColumn || 'name';
    let merged = false;

    const parentOf = (record: ObjectLiteral) => readKeyValueParent(record, parentKey, parents.dropped);

    return {
        selection,
        parentIds(records) {
            const ids = new Set<unknown>();

            for (const record of records) {
                const id = parentOf(record);

                if (id !== null && typeof id !== 'undefined') {
                    ids.add(id);
                }
            }

            return [...ids];
        },
        where(scope: IFiltersAdapter) {
            if (table.condition) {
                // the same plan rules as the filter `exists`;
                // server-authored, so compared case-sensitively like
                // there.
                new FiltersVisitor(scope, { caseSensitive: true }).visitFilters(table.condition);
            }

            if (selection.names) {
                scope.whereRaw(
                    `${scope.buildField(keyColumn)} in (${scope.buildParamsPlaceholders(selection.names).join(', ')})`,
                    ...selection.names,
                );
            }

            // a mount without names reads every row but the excluded;
            // the mount skips them again as a second guard.
            if (!selection.names && selection.excluded && selection.excluded.length > 0) {
                scope.whereRaw(
                    `${scope.buildField(keyColumn)} not in (${scope.buildParamsPlaceholders(selection.excluded).join(', ')})`,
                    ...selection.excluded,
                );
            }
        },
        merge(records, rows) {
            const finish = (gated: KeyValueSelection<T>) => {
                registry.mount(records, gated, rows, {
                    parentOf,
                    parentOfRow: (row) => row[table.foreignKey],
                    nameOfRow: (row) => row[keyColumn],
                });

                if (!merged) {
                    merged = true;
                    parents.pending--;
                }

                // a caller builds the next load from the records' parent
                // keys, so only the last merge drops the appended ones.
                if (parents.pending > 0) {
                    return;
                }

                for (const key of parents.appended) {
                    for (const record of records) {
                        stripKeyValueParent(record, key, parents.dropped);
                    }
                }
            };

            // a whole-map read runs the loaded names through the
            // relation's key gate before anything is mounted.
            const gated = gateKeyValueSelection(selection, rows, (row) => row[keyColumn]);

            if (gated instanceof Promise) {
                return gated.then(finish);
            }

            return finish(gated);
        },
    };
}
