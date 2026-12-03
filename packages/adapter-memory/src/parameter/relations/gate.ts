/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IField, IRelation, RelationKeysValidator } from '@rapiq/core';
import { AdapterError, FieldOperator, isObject } from '@rapiq/core';
import type { Projector } from '../../types';

/**
 * Assign `value` as an own property: assigning `__proto__` would run the
 * prototype setter.
 */
function assignOwn(target: Record<string, unknown>, key: string, value: unknown) : void {
    if (key === '__proto__') {
        Object.defineProperty(target, key, {
            value,
            enumerable: true,
            writable: true,
            configurable: true,
        });

        return;
    }

    target[key] = value;
}

/**
 * Compile the deferred key gates of the included relations
 * (`Relation.validateKeys`) into a redactor for a single record: the map
 * under a gated relation keeps only the keys the gate answers with, asked
 * as `<relation>.<key>`. A relation whose keys the fieldset names was
 * gated at parse time and is left alone. The gate must answer
 * synchronously; a Promise is refused with
 * `AdapterError.featureUnsupported('relations:async-key-gate')`. The
 * input is never mutated. Undefined when no relation carries a gate.
 */
export function createRelationKeyGateRedactor<T = Record<string, any>>(
    relations: IRelation[],
    fields: IField[],
) : Projector<T> | undefined {
    const gates : [string, RelationKeysValidator][] = [];

    for (const relation of relations) {
        const { name, validateKeys } = relation;

        if (!validateKeys) {
            continue;
        }

        const prefix = `${name}.`;
        const named = fields.some((field) => field.operator !== FieldOperator.EXCLUDE &&
            field.name.startsWith(prefix));

        if (!named) {
            gates.push([name, validateKeys]);
        }
    }

    if (gates.length === 0) {
        return undefined;
    }

    return (input) => {
        if (!isObject(input)) {
            return input;
        }

        let output : Record<string, unknown> | undefined;

        for (const [name, validateKeys] of gates) {
            const map = (input as Record<string, unknown>)[name];

            if (!isObject(map)) {
                continue;
            }

            const prefix = `${name}.`;
            const kept = validateKeys(Object.keys(map).map((key) => prefix + key));

            if (
                kept !== null &&
                typeof kept === 'object' &&
                typeof (kept as { then?: unknown }).then === 'function'
            ) {
                void Promise.resolve(kept).catch(() => undefined);

                throw AdapterError.featureUnsupported('relations:async-key-gate');
            }

            const gated : Record<string, unknown> = {};

            for (const [key, value] of Object.entries(map)) {
                if ((kept as string[]).includes(prefix + key)) {
                    assignOwn(gated, key, value);
                }
            }

            output = output || { ...(input as Record<string, unknown>) };
            output[name] = gated;
        }

        return (output || input) as T;
    };
}
