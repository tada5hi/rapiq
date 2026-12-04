/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { MemoryKeyValueSource } from './key-value';

export type Predicate = (input: unknown) => boolean;

export type Comparator<T = any> = (a: T, b: T) => number;

export type Projector<T = any> = (input: T) => T;

export type Slicer = <T>(data: T[]) => T[];

export type ApplyOutput<T> = {
    data: T[],

    total: number,

    pagination: {
        limit?: number,
        offset?: number
    }
};



export type QueryVisitorOptions = {
    /**
     * Field keys whose equality (eq/ne/in/nin) and anchored
     * (startsWith/endsWith/contains) comparisons stay
     * case-sensitive instead of the case-insensitive default;
     * `true` opts every field out. Typically forwarded from a
     * schema's `filters.caseSensitive` list.
     */
    caseSensitive?: string[] | boolean,

    /**
     * Key-value side tables (`(name, value)` rows) serving keys of the
     * root or of a relation path (`relation`), mounted onto the
     * returned records and evaluated by filters as an existence check
     * over the scope entity's rows, with the semantics of the SQL
     * adapters' `keyValueSources`.
     */
    keyValueSources?: MemoryKeyValueSource[],
};
