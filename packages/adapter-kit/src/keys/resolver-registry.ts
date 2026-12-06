/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver, ResolvedKey, ScopedKey } from '@rapiq/core';
import { AdapterError, resolveKey } from '@rapiq/core';
import type { KeyResolverRegistryOptions, StoredKeysOptions } from './types';

function joinKey(key: ScopedKey) : string {
    return key.scope.length > 0 ? `${key.scope}.${key.name}` : key.name;
}

/**
 * The keys the records a query reaches store themselves: every field of
 * the owner of the root and, walking the relations breadth-first, of
 * each owner reached, at the first relation path reaching it (an owner
 * reached again, through a cycle or another path, is not walked again).
 */
export function collectStoredKeys<OWNER>(options: StoredKeysOptions<OWNER>) : ScopedKey[] {
    const output : ScopedKey[] = [];
    const visited = new Set<OWNER>();
    const queue = [''];

    while (queue.length > 0) {
        const scope = queue.shift() as string;
        const owner = options.ownerOf(scope);

        if (typeof owner === 'undefined' || visited.has(owner)) {
            continue;
        }

        visited.add(owner);

        for (const name of options.fieldsOf(owner)) {
            const path = scope.length > 0 ? `${scope}.${name}` : name;

            output.push({ scope, name });

            if (options.isRelation(owner, name, path)) {
                queue.push(path);
            }
        }
    }

    return output;
}

/**
 * The key resolvers of one adapter, shared by its sub-adapters: a key is
 * read by the relation paths the adapter knows, longest first
 * (`resolveKey()`), in the context the adapter renders in.
 */
export class KeyResolverRegistry<
    CONTEXT = unknown,
    RESOLVER extends IKeyResolver<CONTEXT, any, any, any> = IKeyResolver<CONTEXT, any, any, any>,
> {
    readonly resolvers: readonly RESOLVER[];

    protected options: KeyResolverRegistryOptions<CONTEXT>;

    constructor(resolvers: readonly RESOLVER[], options: KeyResolverRegistryOptions<CONTEXT>) {
        this.resolvers = [...resolvers];
        this.options = options;
    }

    /**
     * The context `IKeyResolver.has` is asked in outside a filter.
     */
    context() : CONTEXT {
        return this.options.context();
    }

    /**
     * Ask every resolver to check itself against the whole list, in the
     * adapter's context (`IKeyResolver.validate`), then refuse a resolver
     * without such a check claiming a key the records store themselves
     * (`storedKeys`, `featureUnsupported('key-resolver:overlap')`): an
     * adapter calls it once, when it is constructed.
     */
    validate() : void {
        const context = this.options.context();

        for (const resolver of this.resolvers) {
            if (resolver.validate) {
                resolver.validate(this.resolvers, context);
            }
        }

        if (!this.options.storedKeys) {
            return;
        }

        // a resolver claiming a column would serve it in the column's
        // place: a configuration fault, like two resolvers of one key. A
        // resolver with its own check knows its names better (a prefix
        // named like the relation of its rows, say).
        const unchecked = this.resolvers.filter((resolver) => !resolver.validate);

        if (unchecked.length === 0) {
            return;
        }

        for (const key of this.options.storedKeys()) {
            for (const resolver of unchecked) {
                if (resolver.has(key, context)) {
                    throw AdapterError.featureUnsupported(
                        'key-resolver:overlap',
                        `A key resolver claims the key ${joinKey(key)}, which its records store themselves.`,
                    );
                }
            }
        }
    }

    /**
     * The scoped key `name` reads as and the resolver claiming it;
     * `resolver` is undefined for a column.
     */
    resolve(name: string, context: CONTEXT = this.options.context()) : ResolvedKey<RESOLVER> {
        return resolveKey(this.resolvers, name, {
            context,
            isRelationPath: this.options.isRelationPath,
        });
    }
}
