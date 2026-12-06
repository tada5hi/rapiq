/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IKeyResolver,
    KeyClaim,
    KeyMount,
    KeyResolverMap,
    QuerySchemaLookup,
    QuerySchemaNameLookup,
    ResolvedKey,
    SchemaRegistry,
} from '@rapiq/core';
import {
    AdapterError,
    createQuerySchemaLookup,
    createQuerySchemaNameLookup,
    isObject,
    readQuerySchemaStamp,
    resolveKey,
    stringifyKey,
} from '@rapiq/core';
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
) : Record<string, RESOLVER[]> | undefined {
    const output = new Map<string, RESOLVER[]>();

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
 * The names a resolver serves (`IKeyResolver.keyMount`), undefined for
 * a resolver naming none.
 */
function readKeyMount(resolver: unknown) : KeyMount | undefined {
    const mount = isObject(resolver) ? (resolver as { keyMount?: unknown }).keyMount : undefined;

    return isObject(mount) && typeof (mount as Partial<KeyMount>).resolve === 'function' ?
        mount as KeyMount :
        undefined;
}

/**
 * The key resolvers of one adapter, by the name of the schema whose
 * records they serve, shared by its sub-adapters: a key is read by the
 * relation paths the adapter knows, longest first, and asked of the
 * resolvers of each path's records (`resolveKey()`), in the context of
 * that path. Bound to a read, the resolvers of a path are those its
 * schema object declares (`defineSchema({ keyResolvers })`), then the
 * adapter's, then the read's own, each once.
 */
export class KeyResolverRegistry<
    CONTEXT = unknown,
    RESOLVER extends IKeyResolver<CONTEXT, any, any, any> = IKeyResolver<CONTEXT, any, any, any>,
> {
    /**
     * The resolvers of the adapter (and of a read, for a bound registry)
     * by the name of the schema whose records they serve.
     */
    readonly resolvers: Readonly<Record<string, readonly RESOLVER[]>>;

    protected options: KeyResolverRegistryOptions<CONTEXT, RESOLVER>;

    /**
     * The resolvers of the records at each relation path met.
     *
     * @internal
     */
    protected lists: Map<string, readonly RESOLVER[]>;

    constructor(resolvers: KeyResolverMap<RESOLVER>, options: KeyResolverRegistryOptions<CONTEXT, RESOLVER>) {
        this.resolvers = mergeKeyResolvers(resolvers) ?? {};
        this.options = {
            ...options,
            validated: options.validated ?? new WeakSet(),
        };
        this.lists = new Map();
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
        for (const items of Object.values(this.resolvers)) {
            this.validateList(items);
        }
    }

    /**
     * Ask every resolver of one list to check itself against the list.
     *
     * @internal
     */
    protected validateList(items: readonly RESOLVER[]) : void {
        const context = this.options.context('');

        for (const resolver of items) {
            if (resolver.validate) {
                resolver.validate(items, context);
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
     * resolvers: the resolvers each schema object the read reaches
     * declares (`defineSchema({ keyResolvers })`), then this registry's,
     * then `input.resolvers`, the read's own (a resolver listed twice
     * counts once), each list checked as a whole; and the schema of each
     * relation path's records, the schema the query was parsed against,
     * else the adapter's `schema` and `registry` (`createQuerySchemaNameLookup()`).
     * A read with resolvers of a map but no schema information is
     * refused as a whole, whatever it names
     * (`featureUnsupported('key-resolver:schema')`, a server
     * configuration fault: parse the query against a named schema, or
     * pass the adapter the schema of a query built by hand); the
     * resolvers a schema declares need its schema information, so
     * without it no key is found.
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
        const resolvers = mergeKeyResolvers<RESOLVER>(this.resolvers, input.resolvers) ?? {};
        let schemaOf : QuerySchemaNameLookup | undefined;
        let schemaAt : QuerySchemaLookup | undefined;
        let declares = false;
        let root : string | undefined;

        if (this.options.read && this.options.schemaOf) {
            const own = createQuerySchemaNameLookup(input.query);

            ({ schemaOf, schemaAt } = this.options);
            declares = !!this.options.declares;
            root = own ? own('') : undefined;
        } else {
            const fallback = this.options.read ? {} : { schema: input.schema, registry: input.registry };

            const stamp = input.query ? readQuerySchemaStamp(input.query) : undefined;

            // without schema information (no parse stamp, no schema name)
            // both stay unset: the read knows no schema of its records.
            if (stamp || fallback.schema) {
                schemaOf = createQuerySchemaNameLookup(input.query, fallback);
                schemaAt = createQuerySchemaLookup(input.query, fallback);

                const registry : SchemaRegistry | undefined = stamp ? stamp.registry : input.registry;
                const reached = [schemaAt(''), ...(registry ? registry.getAll() : [])];

                declares = reached.some((schema) => !!schema && schema.keyResolvers.length > 0);
            }
        }

        const added = new Set(Object.keys(input.resolvers ?? {}).filter((name) => (input.resolvers![name] ?? []).length > 0));
        const output = new KeyResolverRegistry<CONTEXT, RESOLVER>(resolvers, {
            ...this.options,
            schemaOf,
            schemaAt,
            declares,
            added: new Set([...this.options.added ?? [], ...added]),
            read: true,
        });

        const registers = Object.values(resolvers).some((items) => items.length > 0);

        if (!registers) {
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
        return !this.options.declares && Object.values(this.resolvers).every((items) => items.length === 0);
    }

    /**
     * The resolvers of the records at `path`: those their schema object
     * declares, then the registry's own of their schema, each once;
     * none for records without a schema. A list adding declared
     * resolvers is checked as a whole the first time it is met
     * (`IKeyResolver.validate`), once per schema object unless the read
     * added resolvers of that schema.
     */
    resolversAt(path: string) : readonly RESOLVER[] {
        const cached = this.lists.get(path);

        if (cached) {
            return cached;
        }

        const name = this.schemaOf(path);
        const own = name && Object.hasOwn(this.resolvers, name) ? this.resolvers[name]! : [];
        const schema = name && this.options.schemaAt ? this.options.schemaAt(path) : undefined;
        const declared = (schema ? schema.keyResolvers : []) as readonly unknown[] as readonly RESOLVER[];
        let list : readonly RESOLVER[] = own;

        if (declared.length > 0) {
            list = [...new Set([...declared, ...own])];

            const added = !!name && !!this.options.added && this.options.added.has(name);

            if (added || !this.options.validated!.has(schema!)) {
                this.validateList(list);

                if (!added) {
                    this.options.validated!.add(schema!);
                }
            }
        }

        this.lists.set(path, list);

        return list;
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
            resolvers: (path) => this.resolversAt(path),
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
        const mount = this.options.isStored ? readKeyMount(resolver) : undefined;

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
     * order of the resolvers (those a schema declares as first met, the
     * root first, then the registry's by schema and registration) and of
     * their paths (the root first). `accept` checks a load before it is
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

        // the paths of each resolver's records, the root first.
        const at = new Map<RESOLVER, string[]>();

        for (const path of paths) {
            for (const resolver of this.resolversAt(path)) {
                at.set(resolver, [...at.get(resolver) ?? [], path]);
            }
        }

        // the resolvers schemas declare in the order first met, then the
        // registry's in the order of their schemas and registration.
        const registered = Object.values(this.resolvers).flat();
        const order = [
            ...Array.from(at.keys()).filter((resolver) => !registered.includes(resolver)),
            ...registered.filter((resolver) => at.has(resolver)),
        ];

        for (const resolver of new Set(order)) {
            const items = at.get(resolver)!;

            for (const path of items) {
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

        return output;
    }
}
