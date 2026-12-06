/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyResolverRegistry } from '@rapiq/adapter-kit';
import type {
    ICondition,
    IKeyResolver,
    KeyLoad,
    KeyLoaded,
    MaybeAsync,
    ObjectLiteral,
} from '@rapiq/core';
import type { Predicate } from '../types';

/**
 * What a key resolver of `@rapiq/adapter-memory` evaluates in.
 */
export type MemoryKeyContext = {
    /**
     * The relation path of the records a key or a load is resolved for
     * (`''` for the root).
     */
    path: string,
    /**
     * Compile a server-authored condition (a restriction of the rows a
     * resolver reads, say) into a predicate, by the plan rules of a
     * filter and case-sensitively.
     */
    compile(condition: ICondition): Predicate,
    /**
     * The value `build` answers for `token`, built once per evaluation
     * of the query (an `apply()` of a page of records) and anew outside
     * one: a resolver indexes the rows it reads when the query runs this
     * way, never when it is compiled.
     */
    memo<T>(token: object, build: () => T): T,
};

/**
 * The fragment a filter leaf on a claimed key becomes: a predicate over
 * a record the key belongs to (the root record, or the element bound to
 * the relation path, `null` for an absent one).
 */
export type MemoryKeyFragment = Predicate;

/**
 * One batched load of a key resolver of `@rapiq/adapter-memory`: the
 * generic load shape (`reference`, `requires`) and the rows it reads for
 * the references of its records. A load without `fetch` reads no rows and
 * mounts with none (a key computed from the record).
 */
export type MemoryKeyLoad = KeyLoad & {
    /**
     * Read the rows of the references; never called without references.
     * A Promise (a remote source) is awaited by `applyAsync()` /
     * `applyQueryAsync()`; the synchronous `apply()` refuses it
     * (`featureUnsupported('key-resolver:async-mount')`) once the fetch
     * answered with it, so the fetch has started.
     */
    fetch?(referenceIds: unknown[]): MaybeAsync<ObjectLiteral[]>,
    /**
     * Has no effect here: the mount reads the records themselves, which
     * keep every property. Accepted so a resolver shares its load shape
     * with the other adapters.
     */
    requires?: string[],
};

/**
 * What `IKeyResolver.mount` receives for one load of a key resolver of
 * `@rapiq/adapter-memory`.
 */
export type MemoryKeyLoaded<LOAD extends MemoryKeyLoad = MemoryKeyLoad> = KeyLoaded<LOAD>;

/**
 * A key resolver of `@rapiq/adapter-memory`.
 */
export type MemoryKeyResolver = IKeyResolver<MemoryKeyContext, MemoryKeyFragment, MemoryKeyLoad[], MemoryKeyLoaded>;

/**
 * The key resolvers of a compiled query or filter, and how one
 * evaluation of it runs (see `MemoryKeyContext.memo`). Not part of the
 * package's exports.
 */
export type MemoryKeyRegistry = KeyResolverRegistry<MemoryKeyContext, MemoryKeyResolver> & {
    evaluate<R>(fn: () => R): R,
};

/**
 * Mount the keys of a record read onto copies of a page of records (see
 * {@link createKeyMounter}).
 *
 * @internal
 */
export type KeyMounter<T> = {
    /**
     * Mount synchronously; a fetch or a mount answering with a Promise
     * is refused with `featureUnsupported('key-resolver:async-mount')`.
     */
    mount(records: T[]): T[],
    /**
     * Mount, awaiting each fetch and each mount, one load after the
     * other in plan order.
     */
    mountAsync(records: T[]): Promise<T[]>,
};
