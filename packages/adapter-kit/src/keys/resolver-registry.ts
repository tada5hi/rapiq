/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IKeyResolver,
    KeyClaim,
    KeyDeclaration,
    KeyResolverMap,
    ResolvedKey,
} from '@rapiq/core';
import {
    AdapterError,
    isKeyDeclaration,
    isObject,
    querySchemaLookup,
    resolveKey,
    stringifyKey,
} from '@rapiq/core';
import { DeclaredKeyResolver } from '../declaration/module';
import type { KeyValueMount } from '../key-value/mount/types';
import type { KeyResolverReadInput, KeyResolverRegistryOptions } from './types';

/**
 * The resolvers of `maps`, per schema in the order of the maps, each
 * resolver once: a read's own resolvers follow the adapter's, and a
 * list registered by both counts once. Undefined when no map registers
 * a resolver.
 *
 * @internal
 */
export function mergeKeyResolvers<RESOLVER>(
    ...maps: (KeyResolverMap<RESOLVER> | undefined)[]
) : KeyResolverMap<RESOLVER> | undefined {
    const output = new Map<string, (RESOLVER | KeyDeclaration)[]>();

    for (const map of maps) {
        for (const [schema, items] of Object.entries(map ?? {})) {
            const list = output.get(schema) ?? [];

            for (const item of items) {
                if (!list.includes(item)) {
                    list.push(item);
                }
            }

            if (list.length > 0) {
                output.set(schema, list);
            }
        }
    }

    return output.size > 0 ? Object.fromEntries(output) : undefined;
}

/**
 * The mount of a resolver serving the names of a key-value source (a
 * key table, key rows or key relation resolver), undefined for any
 * other.
 */
function readKeyValueMount(resolver: unknown) : KeyValueMount | undefined {
    if (resolver instanceof DeclaredKeyResolver) {
        return resolver.keyMount;
    }

    const source = isObject(resolver) ? (resolver as { source?: unknown }).source : undefined;
    const mount = isObject(source) ? (source as { mount?: unknown }).mount : undefined;

    return isObject(mount) && typeof (mount as Partial<KeyValueMount>).resolve === 'function' ?
        mount as KeyValueMount :
        undefined;
}

/**
 * The key resolvers of one adapter, by the name of the schema whose
 * records they serve, shared by its sub-adapters: a key is read by the
 * relation paths the adapter knows, longest first, and asked of the
 * resolvers of the schema of each path's records (`resolveKey()`), in
 * the context of that path. A declared key (`computedKey()`,
 * `remoteKey()`) is served by a {@link DeclaredKeyResolver}, its
 * reference defaulting to the `primaryKey` the adapter knows.
 */
export class KeyResolverRegistry<
    CONTEXT = unknown,
    RESOLVER extends IKeyResolver<CONTEXT, any, any, any> = IKeyResolver<CONTEXT, any, any, any>,
> {
    /**
     * The resolvers by schema, a declared key interpreted as a
     * {@link DeclaredKeyResolver}.
     */
    readonly resolvers: Readonly<Record<string, readonly RESOLVER[]>>;

    /**
     * The resolvers and declared keys as registered, which a read adds
     * its own to.
     *
     * @internal
     */
    protected registered: KeyResolverMap<RESOLVER>;

    protected options: KeyResolverRegistryOptions<CONTEXT, RESOLVER>;

    constructor(resolvers: KeyResolverMap<RESOLVER>, options: KeyResolverRegistryOptions<CONTEXT, RESOLVER>) {
        const { primaryKey } = options;
        // one resolver per declaration for the adapter and its reads: a
        // read continuing another finds the resolvers it claimed with.
        const declared = options.declared ?? new WeakMap<object, unknown>();
        const interpret = (declaration: KeyDeclaration) : RESOLVER => {
            let resolver = declared.get(declaration) as RESOLVER | undefined;

            if (!resolver) {
                resolver = new DeclaredKeyResolver(declaration, primaryKey ? { primaryKey } : {}) as unknown as RESOLVER;
                declared.set(declaration, resolver);
            }

            return resolver;
        };

        this.registered = resolvers;
        this.resolvers = Object.fromEntries(Object.entries(resolvers).map(([schema, items]) => [
            schema,
            items.map((item) => (isKeyDeclaration(item) ? interpret(item) : item)),
        ]));
        this.options = { ...options, declared };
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
     * This registry for the read of `input.query`, the one the
     * sub-adapters of every entry point read keys through: the answer of
     * {@link bindRead}, undefined without any resolver (every key is a
     * column).
     */
    forRead(input: KeyResolverReadInput<RESOLVER>) : KeyResolverRegistry<CONTEXT, RESOLVER> | undefined {
        const output = this.bindRead(input);

        return output.isEmpty() ? undefined : output;
    }

    /**
     * This registry bound to the read of `input.query`, with or without
     * resolvers: `input.resolvers`, the read's own, added per schema after
     * this registry's ones (a list registered by both counts once) and
     * checked with them, and the schema of each relation path's records,
     * the schema the query was parsed against, else the adapter's
     * `schema` and `registry` (`querySchemaLookup()`). A read with
     * resolvers but no schema information is refused as a whole, whatever
     * it names (`featureUnsupported('key-resolver:schema')`, a server
     * configuration fault: parse the query against a named schema, or
     * pass the adapter the schema of a query built by hand).
     *
     * Bound through the registry of a read, it continues that read (an
     * adapter's `clear: false`): with its resolvers, and with its schema,
     * which neither a schema the query carries nor the adapter's options
     * replace. A read with resolvers continuing one parsed against
     * another root schema (another name) is refused
     * (`featureUnsupported('key-resolver:continuation')`, a server fault:
     * a read cannot continue across roots); one continuing a read without
     * schema information reads the schema its query carries.
     */
    bindRead(input: KeyResolverReadInput<RESOLVER>) : KeyResolverRegistry<CONTEXT, RESOLVER> {
        const resolvers = mergeKeyResolvers(this.registered, input.resolvers) ?? {};
        let schemaOf : ((path: string) => string | undefined) | undefined;
        let root : string | undefined;

        if (this.options.read) {
            const own = querySchemaLookup(input.query);

            schemaOf = this.options.schemaOf ?? own;
            root = this.options.schemaOf && own ? own('') : undefined;
        } else {
            schemaOf = querySchemaLookup(input.query, { schema: input.schema, registry: input.registry });
        }

        const output = new KeyResolverRegistry<CONTEXT, RESOLVER>(resolvers, {
            ...this.options,
            schemaOf,
            read: true,
        });

        if (output.isEmpty()) {
            return output;
        }

        if (!schemaOf) {
            throw AdapterError.featureUnsupported(
                'key-resolver:schema',
                'The read has key resolvers, but the schema of its records is unknown: parse the query against a named ' +
                'schema, or pass the adapter the schema and the registry of a query built by hand.',
            );
        }

        const continued = schemaOf('');

        if (root && root !== continued) {
            throw AdapterError.featureUnsupported(
                'key-resolver:continuation',
                `The read continues a read of ${continued ? `the schema ${continued}` : 'records without a schema'}, ` +
                `but its query was parsed against the schema ${root}: a read cannot continue across roots.`,
            );
        }

        if (input.resolvers) {
            output.validate();
        }

        return output;
    }

    /**
     * Whether the registry has no resolver: a read through it reads
     * every key as a column.
     */
    isEmpty() : boolean {
        return Object.values(this.resolvers).every((items) => items.length === 0);
    }

    /**
     * The name of the schema of the records at `path`, undefined when
     * they have none or the registry is no read's.
     *
     * @internal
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
            schemaOf: (path) => this.schemaOf(path),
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
     * Refuse a key-value source mounting a name the records at `path`
     * store themselves when they are read whole: each flat name, or the
     * prefix of its map.
     *
     * @internal
     */
    protected assertWholeRead(path: string, resolver: RESOLVER) : void {
        const mount = this.options.isStored ? readKeyValueMount(resolver) : undefined;

        if (!mount) {
            return;
        }

        const names = typeof mount.prefix === 'undefined' ? mount.names || [] : [mount.prefix];

        for (const name of names) {
            if (this.options.isStored!({ path, name }, resolver)) {
                throw AdapterError.featureUnsupported(
                    'key-resolver:overlap',
                    `A key resolver serves the key ${stringifyKey({ path, name })}, which its records store themselves.`,
                );
            }
        }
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
     * planned. A path read whole mounts every name a key-value source
     * serves: one its records store themselves (`isStored`: a column, a
     * relation) is refused before any load is planned
     * (`featureUnsupported('key-resolver:overlap')`), as a claim of it
     * would be. The resolvers of a schema appearing at two paths read
     * once per path: no load batches the records of two paths.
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

                    if (read) {
                        this.assertWholeRead(path, resolver);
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
