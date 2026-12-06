/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver, SchemaKey } from '../types';

/**
 * A key of the records at a relation path: the path (`''` for the root)
 * and the key relative to those records.
 */
export type PathKey = {
    path: string,
    name: string,
};

/**
 * How an adapter reads a query key: the relation path of the records it
 * belongs to and the key relative to them, and, when a resolver claims
 * it, the key of their schema and that resolver.
 */
export type ResolvedKey<RESOLVER = IKeyResolver> = PathKey & (
    { key: SchemaKey, resolver: RESOLVER } |
    { key?: undefined, resolver?: undefined }
);

/**
 * A requested key paired with the resolver claiming it, at the relation
 * path of its records.
 */
export type KeyClaim<RESOLVER = IKeyResolver<any, any, any, any>> = {
    resolver: RESOLVER,
    key: SchemaKey,
    path: string,
};

export type ResolveKeyOptions<CONTEXT = unknown, RESOLVER = IKeyResolver> = {
    /**
     * The resolvers by the name of the schema whose records they serve,
     * or the resolvers of the records at a relation path, given the name
     * of their schema.
     */
    resolvers: Readonly<Record<string, readonly RESOLVER[]>> | ((path: string, schema: string) => readonly RESOLVER[]),
    /**
     * The context `IKeyResolver.has` is asked in for the records of a
     * relation path.
     */
    context: (path: string) => CONTEXT,
    /**
     * The name of the schema of the records a relation path reaches,
     * undefined for records without one (see `createQuerySchemaNameLookup()`).
     */
    schemaOf: (path: string) => string | undefined,
    /**
     * Whether a dotted head of a key is a relation path of the query's
     * root (`user`, `role.users`). Default: never, so every key reads
     * at the root.
     */
    isRelationPath?: (path: string) => boolean,
};
