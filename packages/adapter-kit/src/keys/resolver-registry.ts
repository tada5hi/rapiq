/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver, ResolvedKey } from '@rapiq/core';
import { AdapterError, resolveKey, stringifyKey } from '@rapiq/core';
import type { KeyResolverRegistryOptions } from './types';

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
     * adapter's context (`IKeyResolver.validate`): an adapter calls it
     * once, when it is constructed.
     */
    validate() : void {
        const context = this.options.context();

        for (const resolver of this.resolvers) {
            if (resolver.validate) {
                resolver.validate(this.resolvers, context);
            }
        }
    }

    /**
     * The scoped key `name` reads as and the resolver claiming it;
     * `resolver` is undefined for a column. A resolver without its own
     * `validate` hook claiming a key its records store themselves
     * (`isStored`: a column, a relation) would serve it in the column's
     * place, a configuration fault like two resolvers of one key: it is
     * refused with `featureUnsupported('key-resolver:overlap')`. A
     * resolver with its own check knows its names better (a prefix named
     * like the relation of its rows, say).
     */
    resolve(name: string, context: CONTEXT = this.options.context()) : ResolvedKey<RESOLVER> {
        const resolved = resolveKey(this.resolvers, name, {
            context,
            isRelationPath: this.options.isRelationPath,
        });
        const { isStored } = this.options;

        if (
            resolved.resolver &&
            !resolved.resolver.validate &&
            isStored &&
            isStored(resolved.key)
        ) {
            throw AdapterError.featureUnsupported(
                'key-resolver:overlap',
                `A key resolver claims the key ${stringifyKey({ path: resolved.key.scope, name: resolved.key.name })}, ` +
                'which its records store themselves.',
            );
        }

        return resolved;
    }
}
