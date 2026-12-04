/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueKeys, NestedResourceKeys, PrevIndex } from '../../../types';

export type RelationsBuildInput<
    T extends Record<PropertyKey, any>,
    DEPTH extends number = 5,
> = [DEPTH] extends [0] ?
    never : {
        [K in keyof T & string]?: T[K] extends Array<infer ELEMENT> ?
            (
                ELEMENT extends Record<PropertyKey, any> ?
                    RelationsBuildInput<ELEMENT, PrevIndex[DEPTH]> | boolean :
                    never
            ) :
            T[K] extends Record<PropertyKey, any> ?
                RelationsBuildInput<T[K], PrevIndex[DEPTH]> | boolean :
                never
    } |
    (NestedResourceKeys<T, DEPTH> | KeyValueKeys<T>)[] |
    NestedResourceKeys<T, DEPTH> |
    KeyValueKeys<T>;
