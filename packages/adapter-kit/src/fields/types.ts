/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral, PathKey } from '@rapiq/core';

export type ReadCompletionInput = {
    /**
     * Load and mount the keys of the key resolvers onto the fetched
     * records, in place.
     */
    hydrate: (records: ObjectLiteral[]) => Promise<void> | void,
    /**
     * The post-fetch pass of the field conditions, in place
     * (`redactFieldConditions` of `@rapiq/adapter-memory` with the read's
     * fields and case policy); absent when the fields carry no condition
     * and no internal field.
     */
    redact?: (records: ObjectLiteral[]) => void,
    /**
     * The keys the read selected for the server alone, removed after the
     * pass: the columns and relations only a field condition reads, and
     * whatever else the adapter added for its own use.
     */
    strip: PathKey[],
};

export type ReadCompletion = {
    hydrate: (records: ObjectLiteral[]) => Promise<void>,
    complete: (records: ObjectLiteral[]) => Promise<void>,
};
