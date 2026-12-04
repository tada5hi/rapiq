/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IField, IRelation, KeyValueGate } from '@rapiq/core';
import {
    AdapterError,
    FieldOperator,
    isObject,
    isPromiseLike,
} from '@rapiq/core';
import type { KeyValueGateApplier } from './types';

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
 * Ask `keyValueGate` once, synchronously, about `keys`.
 */
function settle(keyValueGate: KeyValueGate, keys: string[]) : Set<string> {
    if (keys.length === 0) {
        return new Set();
    }

    const kept = keyValueGate(keys);

    if (isPromiseLike(kept)) {
        void Promise.resolve(kept).catch(() => undefined);

        throw AdapterError.featureUnsupported('relations:key-value-async-gate');
    }

    return new Set(kept as string[]);
}

type Gate = [string, KeyValueGate | undefined, Set<string>];

/**
 * The keys of the maps under `name`, as query keys
 * (`<relation>.<key>`), minus the excluded.
 */
function collectKeys(records: unknown[], gate: Gate) : Set<string> {
    const [name, , excluded] = gate;
    const prefix = `${name}.`;
    const keys = new Set<string>();

    for (const record of records) {
        const map = isObject(record) ? (record as Record<string, unknown>)[name] : undefined;

        if (isObject(map)) {
            for (const key of Object.keys(map)) {
                if (!excluded.has(key)) {
                    keys.add(prefix + key);
                }
            }
        }
    }

    return keys;
}

/**
 * Rebuild the map under `name` of every record with the kept keys.
 */
function rebuild<T>(records: T[], name: string, kept: Set<string>) : T[] {
    const prefix = `${name}.`;

    return records.map((record) => {
        const map = isObject(record) ? (record as Record<string, unknown>)[name] : undefined;

        if (!isObject(map)) {
            return record;
        }

        const gated : Record<string, unknown> = {};

        for (const [key, value] of Object.entries(map)) {
            if (kept.has(prefix + key)) {
                assignOwn(gated, key, value);
            }
        }

        return { ...(record as Record<string, unknown>), [name]: gated } as T;
    });
}

/**
 * Compile the deferred key gates of the included relations
 * (`Relation.keyValueGate`): the map under a gated relation keeps only
 * the keys the gate answers with, asked as `<relation>.<key>`. A
 * relation whose keys the fieldset names was gated at parse time and is
 * left alone, as is a relation `isServed` reports (a key-value source
 * builds its map, gate included). A whole-map read of an included
 * relation also drops the keys the fieldset excludes
 * (`fields[attributes]=-salary`), before the gate sees the rest, as the
 * SQL backends never load them. `apply` needs a synchronous gate; a
 * Promise is refused with
 * `AdapterError.featureUnsupported('relations:key-value-async-gate')`,
 * while `applyAsync` awaits it. Undefined when no relation carries a
 * gate or an exclusion.
 */
export function createKeyValueGateApplier<T = Record<string, any>>(
    relations: IRelation[],
    fields: IField[],
    isServed: (name: string) => boolean = () => false,
) : KeyValueGateApplier<T> | undefined {
    const gates : Gate[] = [];

    for (const relation of relations) {
        const { name, keyValueGate } = relation;
        const prefix = `${name}.`;

        if (isServed(name)) {
            continue;
        }

        const named = fields.some((field) => field.operator !== FieldOperator.EXCLUDE &&
            field.name.startsWith(prefix));

        if (named) {
            continue;
        }

        const excluded = new Set<string>();

        for (const field of fields) {
            if (field.operator === FieldOperator.EXCLUDE && field.name.startsWith(prefix)) {
                excluded.add(field.name.substring(prefix.length));
            }
        }

        if (keyValueGate || excluded.size > 0) {
            gates.push([name, keyValueGate, excluded]);
        }
    }

    if (gates.length === 0) {
        return undefined;
    }

    return {
        apply(records) {
            let output = records;

            for (const gate of gates) {
                const keys = collectKeys(output, gate);
                const kept = gate[1] ? settle(gate[1], [...keys]) : keys;

                output = rebuild(output, gate[0], kept);
            }

            return output;
        },
        async applyAsync(records) {
            let output = records;

            for (const gate of gates) {
                const keys = collectKeys(output, gate);
                let kept = keys;

                if (gate[1] && keys.size > 0) {
                    kept = new Set(await gate[1]([...keys]));
                } else if (gate[1]) {
                    kept = new Set();
                }

                output = rebuild(output, gate[0], kept);
            }

            return output;
        },
    };
}
