/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IKeyResolver,
    IQuery,
    KeyClaim,
    KeyResolverMap,
    KeySchemaSource, 
    ResolvedKey, 
} from '@rapiq/core';
import {
    AdapterError,
    createSchemaLookup,
    readQuerySchema,
    resolveKey,
    stringifyKey,
} from '@rapiq/core';
import type { KeyResolverRegistryOptions } from './types';

/**
 * The resolvers of `maps`, per schema in the order of the maps: a read's
 * own resolvers follow the adapter's. Undefined when no map registers a
 * resolver.
 */
export function mergeKeyResolvers<RESOLVER>(
    ...maps: (KeyResolverMap<RESOLVER> | undefined)[]
) : KeyResolverMap<RESOLVER> | undefined {
    const output = new Map<string, RESOLVER[]>();

    for (const map of maps) {
        for (const [schema, items] of Object.entries(map ?? {})) {
            if (items.length > 0) {
                output.set(schema, [...(output.get(schema) ?? []), ...items]);
            }
        }
    }

    return output.size > 0 ? Object.fromEntries(output) : undefined;
}

/**
 * The schema lookup of a read: the schema `query` was parsed against
 * (`readQuerySchema()`), else `fallback`, the adapter's own (a query
 * built by hand); undefined without either.
 */
export function createKeySchemaLookup(
    query: IQuery | undefined,
    fallback?: KeySchemaSource,
) : ((path: string) => string | undefined) | undefined {
    const source = (query ? readQuerySchema(query) : undefined) ?? fallback;

    return source ? createSchemaLookup(source) : undefined;
}

/**
 * The key resolvers of one adapter, by the name of the schema whose
 * records they serve, shared by its sub-adapters: a key is read by the
 * relation paths the adapter knows, longest first, and asked of the
 * resolvers of the schema of each path's records (`resolveKey()`), in
 * the context of that path.
 */
export class KeyResolverRegistry<
    CONTEXT = unknown,
    RESOLVER extends IKeyResolver<CONTEXT, any, any, any> = IKeyResolver<CONTEXT, any, any, any>,
> {
    readonly resolvers: KeyResolverMap<RESOLVER>;

    protected options: KeyResolverRegistryOptions<CONTEXT, RESOLVER>;

    constructor(resolvers: KeyResolverMap<RESOLVER>, options: KeyResolverRegistryOptions<CONTEXT, RESOLVER>) {
        this.resolvers = resolvers;
        this.options = options;
    }

    /**
     * The context a resolver is asked in for the records at `path`.
     */
    context(path = '') : CONTEXT {
        return this.options.context(path);
    }

    /**
     * Ask every resolver to check itself against the resolvers registered
     * under its schema, in the adapter's context
     * (`IKeyResolver.validate`): an adapter calls it once, when it is
     * constructed, and a read calls it for a registry adding resolvers.
     */
    validate() : void {
        const context = this.options.context('');

        for (const items of Object.values(this.resolvers)) {
            for (const resolver of items) {
                if (resolver.validate) {
                    resolver.validate(items, context);
                }
            }
        }
    }

    /**
     * This registry for one read: `resolvers`, a read's own, added per
     * schema after this registry's ones and checked with them, and
     * `schemaOf`, the schema lookup of the read (see
     * {@link createKeySchemaLookup}). The read reads keys through the
     * registry it answers.
     */
    forRead(input: {
        resolvers?: KeyResolverMap<RESOLVER>,
        schemaOf?: (path: string) => string | undefined,
    }) : KeyResolverRegistry<CONTEXT, RESOLVER> {
        const resolvers = input.resolvers ?
            mergeKeyResolvers(this.resolvers, input.resolvers) ?? this.resolvers :
            this.resolvers;
        const output = new KeyResolverRegistry<CONTEXT, RESOLVER>(resolvers, {
            ...this.options,
            schemaOf: input.schemaOf,
        });

        if (input.resolvers) {
            output.validate();
        }

        return output;
    }

    /**
     * The name of the schema of the records at `path`, undefined when
     * they have none or the read knows no schema.
     */
    schemaOf(path: string) : string | undefined {
        return this.options.schemaOf ? this.options.schemaOf(path) : undefined;
    }

    /**
     * How `name` reads (`resolveKey()` of `@rapiq/core`): the relation
     * path of its records, the key relative to them and, when a resolver
     * of their schema claims it, the schema key and that resolver. A
     * resolver claiming a key its records store themselves (`isStored`: a
     * column, a relation), or a key below one (a prefix named like a
     * relation would take over its keys), would serve it in the column's
     * place, a configuration fault like two resolvers of one key: it is
     * refused with `featureUnsupported('key-resolver:overlap')`. `context`
     * overrides the context of a path (a filter rendering into a
     * subquery, say).
     */
    resolve(name: string, context: (path: string) => CONTEXT = this.options.context) : ResolvedKey<RESOLVER> {
        const resolved = resolveKey<CONTEXT, RESOLVER>(name, {
            resolvers: this.resolvers,
            context,
            isRelationPath: this.options.isRelationPath,
            ...(this.options.schemaOf ? { schemaOf: this.options.schemaOf } : {}),
        });
        const { isStored } = this.options;

        if (resolved.resolver && isStored && this.isStored(resolved.path, resolved.name, resolved.resolver)) {
            throw AdapterError.featureUnsupported(
                'key-resolver:overlap',
                `A key resolver claims the key ${stringifyKey({ path: resolved.path, name: resolved.name })}, ` +
                'which its records store themselves.',
            );
        }

        return resolved;
    }

    /**
     * Whether the records at `path` store `name`, or a dotted head of it
     * (`attributes` of `attributes.app.theme`), themselves.
     *
     * @internal
     */
    protected isStored(path: string, name: string, resolver: RESOLVER) : boolean {
        const { isStored } = this.options;

        // split at the dots, as a key splits into its readings.
        for (let index = name.indexOf('.'); index > 0; index = name.indexOf('.', index + 1)) {
            if (isStored!({ path, name: name.substring(0, index) }, resolver)) {
                return true;
            }
        }

        return isStored!({ path, name }, resolver);
    }

    /**
     * Ask the resolvers for the loads of a record read, at every
     * relation path the schema they are registered under appears at:
     * the paths read without a fieldset (`whole`) and those of the
     * claimed keys. A resolver is asked once per path with the keys it
     * claims there; one claiming none at a path not read whole is not
     * asked. Each load comes back with the path it mounts onto, in the
     * order of the resolvers (by schema, then registration) and of the
     * paths (the root first). `accept` checks a load before it is
     * planned.
     */
    planLoads<LOAD>(
        claims: KeyClaim<RESOLVER>[],
        whole: string[],
        accept: (load: LOAD, path: string) => void = () => undefined,
    ) : {
        resolver: RESOLVER, 
        load: LOAD, 
        path: string 
    }[] {
        const paths = [...new Set([...whole, ...claims.map((claim) => claim.path)])]
            .sort((a, b) => Number(b.length === 0) - Number(a.length === 0));
        const output : {
            resolver: RESOLVER, 
            load: LOAD, 
            path: string 
        }[] = [];

        for (const [schema, items] of Object.entries(this.resolvers)) {
            const at = paths.filter((path) => this.schemaOf(path) === schema);

            for (const resolver of items) {
                for (const path of at) {
                    const keys = claims
                        .filter((claim) => claim.resolver === resolver && claim.path === path)
                        .map((claim) => claim.key);
                    const read = whole.includes(path);

                    if (keys.length === 0 && !read) {
                        continue;
                    }

                    for (const load of resolver.planLoads({ keys, whole: read }, this.context(path)) as LOAD[]) {
                        accept(load, path);

                        output.push({
                            resolver, 
                            load, 
                            path, 
                        });
                    }
                }
            }
        }

        return output;
    }
}
