/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '../parameter';
import type { SchemaRegistry } from '../schema';
import { toIssuePath } from '../utils';
import type { QuerySchemaStamp } from './types';

/**
 * The brand of the stamp a parse leaves on its query, shared by every
 * copy of the package.
 */
const QUERY_SCHEMA = Symbol.for('@rapiq/core/query-schema');

/**
 * Leave the schema a query was parsed against on it: in memory only, as
 * a non-enumerable property, so no comparison and no encoding reads it.
 *
 * @internal
 */
export function stampQuerySchema(query: IQuery, stamp: QuerySchemaStamp) : void {
    Object.defineProperty(query, QUERY_SCHEMA, {
        value: { ...stamp },
        enumerable: false,
        configurable: true,
    });
}

/**
 * The schema a query was parsed against, undefined for a query built by
 * hand or parsed without a named schema.
 *
 * @internal
 */
export function readQuerySchemaStamp(query: IQuery) : QuerySchemaStamp | undefined {
    return (query as unknown as Record<symbol, QuerySchemaStamp | undefined>)[QUERY_SCHEMA];
}

/**
 * The name of the schema of the records each relation path of a query
 * reaches (`''` for the root): the schema the query was parsed against,
 * else `fallback`, an adapter's own `schema` and `registry` options for
 * a query built by hand; undefined without either (no schema
 * information). The relations are walked through the registry the way
 * a parse resolves them (a relation maps to the schema its
 * `schemaMapping` names, else to the schema of its own name); a path
 * whose records have no schema answers undefined, and without a
 * registry only the root has one.
 */
export function querySchemaLookup(
    query: IQuery | undefined,
    fallback: { schema?: string, registry?: SchemaRegistry } = {},
) : ((path: string) => string | undefined) | undefined {
    const stamp = query ? readQuerySchemaStamp(query) : undefined;
    const name = stamp ? stamp.schema : fallback.schema;

    if (!name) {
        return undefined;
    }

    const registry = stamp ? stamp.registry : fallback.registry;
    const root = registry ? registry.get(name) : undefined;

    return (path) => {
        if (path.length === 0) {
            return name;
        }

        let schema = root;

        for (const segment of toIssuePath(path)) {
            if (!schema || !registry) {
                return undefined;
            }

            schema = registry.get(schema.mapSchema(segment));
        }

        return schema ? schema.name : undefined;
    };
}
