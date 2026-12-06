/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '../../parameter';
import type { Schema, SchemaRegistry } from '../../schema';
import { toIssuePath } from '../../utils';
import type { QuerySchemaLookup, QuerySchemaNameLookup, QuerySchemaStamp } from './types';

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
 * The schema a query was parsed against and the parser's registry,
 * undefined for a query built by hand or parsed without a schema.
 */
export function readQuerySchemaStamp(query: IQuery) : QuerySchemaStamp | undefined {
    return (query as unknown as Record<symbol, QuerySchemaStamp | undefined>)[QUERY_SCHEMA];
}

/**
 * The name of the schema of the records each relation path of a query
 * reaches (`''` for the root), undefined for records without one.
 *
 * The schema the query was parsed against wins: its relations map
 * through that very schema object (its `schemaMapping`, registered or
 * not), the related schemas resolve by name through the parser's
 * registry, and its name names the root. A query parsed against a
 * schema without a name takes the name of the root from
 * `fallback.schema`, else its root has no schema.
 *
 * `fallback`, an adapter's own `schema` and `registry` options, serves a
 * query built by hand: the schema of that name in the registry maps the
 * relations, and without a registry only the root has a schema. The
 * relations are walked the way a parse resolves them (a relation maps to
 * the schema its `schemaMapping` names, else to the schema of its own
 * name). Without any schema information (no parse, no
 * `fallback.schema`) the lookup answers undefined for every path.
 */
export function createQuerySchemaNameLookup(
    query: IQuery | undefined,
    fallback: { schema?: string, registry?: SchemaRegistry } = {},
) : QuerySchemaNameLookup {
    const resolved = resolveQuerySchema(query, fallback);

    if (!resolved) {
        return () => undefined;
    }

    return (path) => (path.length === 0 ? resolved.name : resolved.at(path)?.name);
}

/**
 * The name of a query's root schema and the schema object at a relation
 * path, undefined without any schema information.
 */
function resolveQuerySchema(
    query: IQuery | undefined,
    fallback: { schema?: string, registry?: SchemaRegistry },
) : { name: string | undefined, at: (path: string) => Schema<any> | undefined } | undefined {
    const stamp = query ? readQuerySchemaStamp(query) : undefined;

    if (!stamp && !fallback.schema) {
        return undefined;
    }

    const name = (stamp ? stamp.schema.name : undefined) || fallback.schema || undefined;
    const registry = stamp ? stamp.registry : fallback.registry;
    let root : Schema<any> | undefined;

    if (stamp) {
        root = stamp.schema;
    } else if (registry && name) {
        root = registry.get(name);
    }

    return {
        name,
        at: (path) => {
            let schema = root;

            if (path.length === 0) {
                return schema;
            }

            for (const segment of toIssuePath(path)) {
                if (!schema || !registry) {
                    return undefined;
                }

                schema = registry.get(schema.mapSchema(segment));
            }

            return schema;
        },
    };
}

/**
 * The schema object of the records each relation path of a query
 * reaches (`''` for the root), undefined for records without one: the
 * same walk as {@link createQuerySchemaNameLookup}. The root is the schema object
 * the query was parsed against (also one without a name), else the
 * schema of `fallback.schema` in `fallback.registry`; a related schema
 * resolves through the registry. An adapter reads the key resolvers
 * declared on it (`defineSchema({ keyResolvers })`). Without any schema
 * information the lookup answers undefined for every path.
 */
export function createQuerySchemaLookup(
    query: IQuery | undefined,
    fallback: { schema?: string, registry?: SchemaRegistry } = {},
) : QuerySchemaLookup {
    const resolved = resolveQuerySchema(query, fallback);

    if (resolved) {
        return (path) => resolved.at(path);
    }

    return () => undefined;
}
