/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import { removePathKeys } from '../keys/path';
import type { ReadCompletion, ReadCompletionInput } from './types';

/**
 * The post-fetch steps of a read. `complete` finishes the fetched
 * records in place, the way the adapter's runners do: it hydrates them,
 * applies the field conditions, then strips what the read selected for
 * the server alone (after the pass, which reads those operands). A
 * record a `hydrate` of the same read mounted is not loaded again.
 * `hydrate` is the adapter's hydrator as it always was.
 */
export function createReadCompletion(input: ReadCompletionInput) : ReadCompletion {
    const hydrated = new WeakSet<object>();

    const hydrate = async (records: ObjectLiteral[]) : Promise<void> => {
        await input.hydrate(records);

        for (const record of records) {
            hydrated.add(record);
        }
    };

    return {
        hydrate,
        complete: async (records: ObjectLiteral[]) : Promise<void> => {
            const pending = records.filter((record) => !hydrated.has(record));

            if (pending.length > 0) {
                await hydrate(pending);
            }

            if (input.redact) {
                input.redact(records);
            }

            removePathKeys(records, input.strip);
        },
    };
}
