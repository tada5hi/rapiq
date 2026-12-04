/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '../errors';
import type { IField, IQuery } from '../parameter';
import { ITSELF, collectConditionFields } from '../parameter';
import type { IKeyValueSourceRegistry } from './registry';

/**
 * Refuse what every adapter refuses on a served key: a sort by one
 * (`featureUnsupported('sorts:key-value')`) and a field visibility gate
 * (`Field.condition`) reading one
 * (`featureUnsupported('fields:condition-key-value')`): the gate runs
 * against the fetched record, which a served name is mounted onto only
 * afterwards. A gate's operands are relative to the record its field is
 * read from.
 *
 * @experimental the key-value source API is for adapter authors and
 * may change in a minor release.
 */
export function assertKeyValueUsage(
    registry: Pick<IKeyValueSourceRegistry, 'resolve'>,
    query: Pick<IQuery, 'fields' | 'sorts'>,
) : void {
    for (const sort of query.sorts.value) {
        if (registry.resolve(sort.name)) {
            throw AdapterError.featureUnsupported('sorts:key-value');
        }
    }

    for (const field of query.fields.value as IField[]) {
        if (!field.condition) {
            continue;
        }

        const prefix = field.name.split('.');

        prefix.pop();

        for (const operand of collectConditionFields(field.condition)) {
            if (operand !== ITSELF && registry.resolve([...prefix, operand].join('.'))) {
                throw AdapterError.featureUnsupported('fields:condition-key-value');
            }
        }
    }
}
