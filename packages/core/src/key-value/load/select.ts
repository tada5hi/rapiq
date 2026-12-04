/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { FieldOperator } from '../../schema';
import type {
    IKeyValueSourceRegistry,
    KeyValueSelectField,
    KeyValueSelection,
} from '../registry';
import type { KeyValueSource } from '../types';
import type { KeyValueLoadOptions } from './types';

/**
 * A requested field: a query field (`IField`) or a
 * `KeyValueSelectField`.
 */
type Field = { name: string, operator?: string };

function isIncluded(field: Field) : boolean {
    return field.operator !== FieldOperator.EXCLUDE;
}

/**
 * Whether `fields` narrow `scope`: the root by any included field, a
 * relation path by an included field directly below it (a pick of a
 * deeper relation does not narrow the traversed one).
 */
function narrowedBy(fields: Field[], scope: string) : boolean {
    const prefix = `${scope}.`;

    return fields.some((field) => {
        if (!isIncluded(field)) {
            return false;
        }

        if (scope.length === 0) {
            return true;
        }

        return field.name.startsWith(prefix) &&
            !field.name.substring(prefix.length).includes('.');
    });
}

/**
 * Pick the key-value loads of a query, by the rules every adapter
 * shares:
 *
 * - A scope (the root, or an included relation path) without a
 *   fieldset loads every served name of its sources.
 * - A requested served name of a relation (`user.locale`) loads for
 *   that relation like a column pick of it, even without an include.
 * - A narrowed scope (`options.narrowed`) loads only the served names
 *   it requests: a scope narrowed to columns loads none.
 * - Exclusions subtract.
 * - A relation joined only for a filter loads nothing.
 * - A key-value relation (nested mount) loads its requested keys, or
 *   its whole map (minus the excluded) when included; a whole-map read
 *   carries the relation's deferred key gate.
 *
 * `fields` are the query's fields (served or not): the default
 * `narrowed` reads the picks among them.
 *
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export function selectKeyValueLoads<T extends KeyValueSource = KeyValueSource>(
    registry: Pick<IKeyValueSourceRegistry<T>, 'resolve' | 'isRelationKey' | 'select'>,
    fields: Field[],
    options: KeyValueLoadOptions = {},
) : KeyValueSelection<T>[] {
    const relations = options.relations || [];
    const scopes = [...(options.scopes ?? relations.map((relation) => relation.name))];
    const narrowed = options.narrowed ?? ((scope: string) => narrowedBy(fields, scope));

    const served : KeyValueSelectField[] = [];
    const requested = new Set<string>();

    for (const field of fields) {
        const resolved = registry.resolve(field.name);

        if (!resolved) {
            continue;
        }

        served.push({ name: field.name, operator: field.operator as KeyValueSelectField['operator'] });

        if (!isIncluded(field)) {
            continue;
        }

        if (resolved.scope.length > 0) {
            requested.add(resolved.scope);

            if (!scopes.includes(resolved.scope)) {
                scopes.push(resolved.scope);
            }
        } else if (!registry.isRelationKey(field.name)) {
            requested.add('');
        }
    }

    const output : KeyValueSelection<T>[] = [];
    const selections = registry.select(served, {
        relations: relations.map((relation) => relation.name),
        scopes,
    });

    for (const selection of selections) {
        const { relation } = selection.source.mount;

        if (typeof relation === 'undefined') {
            if (!requested.has(selection.scope) && narrowed(selection.scope)) {
                continue;
            }

            output.push(selection);

            continue;
        }

        const keyValueGate = selection.names ?
            undefined :
            relations.find((item) => item.name === relation)?.keyValueGate;

        output.push(keyValueGate ? { ...selection, keyValueGate } : selection);
    }

    return output;
}
