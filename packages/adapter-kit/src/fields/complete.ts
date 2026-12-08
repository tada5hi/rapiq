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
 * record a `hydrate` of the same read mounted is not loaded again, and
 * one a `complete` finished is left as it is: a second pass would judge
 * it without the operands the first one stripped. Overlapping calls run
 * one after the other, for the same reason; a rejected one leaves its
 * records unfinished, so a later call can retry them.
 * `hydrate` is the adapter's hydrator as it always was.
 */
export function createReadCompletion(input: ReadCompletionInput) : ReadCompletion {
    const hydrated = new WeakSet<object>();
    // finished already: a second pass would judge them again without the
    // operands the first one stripped.
    const completed = new WeakSet<object>();

    const hydrate = async (records: ObjectLiteral[]) : Promise<void> => {
        await input.hydrate(records);

        for (const record of records) {
            hydrated.add(record);
        }
    };

    const finish = async (records: ObjectLiteral[]) : Promise<void> => {
        const fresh = records.filter((record) => !completed.has(record));

        if (fresh.length === 0) {
            return;
        }

        const pending = fresh.filter((record) => !hydrated.has(record));

        if (pending.length > 0) {
            await hydrate(pending);
        }

        if (input.redact) {
            input.redact(fresh);
        }

        removePathKeys(fresh, input.strip);

        for (const record of fresh) {
            completed.add(record);
        }
    };

    // the calls of this read, chained: a call starts once the previous one
    // settled, so it sees the records that one finished.
    let queue : Promise<void> = Promise.resolve();

    return {
        hydrate,
        complete: (records: ObjectLiteral[]) : Promise<void> => {
            const run = queue.then(() => finish(records));

            queue = run.catch(() => undefined);

            return run;
        },
    };
}
