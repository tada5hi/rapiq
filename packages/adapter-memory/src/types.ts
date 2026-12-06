/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    KeyResolverMap,
    Schema,
    SchemaRegistry,
} from '@rapiq/core';
import type { MemoryKeyResolver } from './keys';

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
     * Key resolvers serving keys that are no properties of the records
     * (`keyRowsResolver()`), by the name of the schema whose records they
     * serve (`defineKeyResolvers()`): a filter on a claimed key is
     * evaluated by its resolver, and the keys a read requests are
     * mounted onto copies of the returned records. A claimed key is
     * refused as a sort, a group, an aggregate and as an operand of a
     * field's condition.
     */
    keyResolvers?: KeyResolverMap<MemoryKeyResolver>,

    /**
     * The schema of the root records: a name in `registry`, or a schema
     * object (registered or not). Key resolvers read the schema of the
     * records at each relation path from it (`SchemaRegistry.createLookup()`):
     * the schema declares its own resolvers, and its name selects those of
     * `keyResolvers`. A read with key resolvers but no `schema` is refused
     * as a whole (`featureUnsupported('key-resolver:schema')`).
     */
    schema?: Schema<any> | string,

    /**
     * The registry the schemas of their related records resolve
     * through; without it only the root has a schema.
     */
    registry?: SchemaRegistry,
};
