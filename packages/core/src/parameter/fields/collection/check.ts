/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { dispatchesTo } from '../../../utils';
import type { IFields, IFieldsVisitor } from './types';

/**
 * A `Fields` collection is identified by its visitor dispatch: accept()
 * of a fields node calls visitFields and nothing else. Works across
 * package instances, where instanceof fails, and distinguishes the
 * structurally identical collection nodes (Fields, Sorts, ...).
 */
export function isFields(input: unknown) : input is IFields {
    return dispatchesTo<IFieldsVisitor<unknown>>(input, 'visitFields');
}

/**
 * Whether any field of the selection carries a per-row condition (see
 * `IField.condition`, hiding its value on some rows), or a whole-prefix
 * read a name suffix condition (`IField.nameSuffixCondition`, hiding some
 * keys below the prefix), or a field is hidden (`IField.hidden`, a
 * required column the client must not see). All are only applied while projecting by
 * `@rapiq/adapter-memory`; the other backends fetch the column for every
 * row (and a map with every key, whatever a key resolver's load
 * narrowed) and rely on the consumer running the fetched rows through
 * `applyFieldConditions` before serializing them. This is the check a
 * response path can assert on to guarantee no hidden value or key ships
 * unredacted.
 */
export function hasFieldConditions(input: IFields | { fields: IFields }) : boolean {
    const fields = isFields(input) ? input : input.fields;

    return fields.value.some(
        (field) => typeof field.condition !== 'undefined' ||
            typeof field.nameSuffixCondition !== 'undefined' ||
            !!field.hidden,
    );
}
