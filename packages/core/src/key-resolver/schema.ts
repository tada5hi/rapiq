/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '../parameter';
import { toIssuePath } from '../utils';
import type { KeySchemaSource } from './types';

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
export function stampQuerySchema(query: IQuery, source: KeySchemaSource) : void {
    Object.defineProperty(query, QUERY_SCHEMA, {
        value: { ...source },
        enumerable: false,
        configurable: true,
    });
}

/**
 * The schema a query was parsed against (see {@link KeySchemaSource}),
 * undefined for a query built by hand or parsed without a schema.
 */
export function readQuerySchema(query: IQuery) : KeySchemaSource | undefined {
    return (query as unknown as Record<symbol, KeySchemaSource | undefined>)[QUERY_SCHEMA];
}

/**
 * The name of the schema of the records each relation path of the root
 * reaches (`''` for the root), walking the relations through the
 * registry the way a parse resolves them (a relation maps to the schema
 * its `schemaMapping` names, else to the schema of its own name);
 * undefined for a path whose records have no schema.
 */
export function createSchemaLookup(source: KeySchemaSource) : (path: string) => string | undefined {
    const { registry } = source;
    const root = typeof source.schema === 'string' ?
        registry?.get(source.schema) :
        source.schema;
    const name = typeof source.schema === 'string' ? source.schema : source.schema.name;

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
