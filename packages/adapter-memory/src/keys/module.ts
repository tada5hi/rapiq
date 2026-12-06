/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoadPlanItem } from '@rapiq/adapter-kit';
import {
    KeyResolverRegistry,
    ReferenceIndex,
    assertKeyLoad,
    collectScopeRecords,
} from '@rapiq/adapter-kit';
import type {
    ICondition,
    IField,
    IRelation,
    KeyClaim,
    MaybeAsync,
    ObjectLiteral,
    ScopedKey,
} from '@rapiq/core';
import {
    AdapterError,
    FieldOperator,
    isObject,
    isPromiseLike,
    isPropertySet,
    toIssuePath,
} from '@rapiq/core';
import { resolvePath } from '../helpers';
import type { Predicate } from '../types';
import type {
    KeyMounter,
    MemoryKeyContext,
    MemoryKeyLoad,
    MemoryKeyRegistry,
    MemoryKeyResolver,
} from './types';

type MemoryKeyLoadItem = KeyLoadPlanItem<MemoryKeyLoad, MemoryKeyResolver>;

/**
 * The key resolvers of a compiled query or filter. Memory knows no
 * relations ahead: every dotted head of a key may be a relation path, so
 * a key reads in the scopes its resolvers serve. Undefined without
 * resolvers.
 *
 * `evaluate(fn)` runs one evaluation (an `apply()` of a page of
 * records): what a resolver memoizes through its context (`memo`, an
 * index of its rows, say) is built once for it and read again by the
 * next one, so the rows are read when the query runs, never when it is
 * compiled. Outside an evaluation nothing is memoized.
 *
 * @internal
 */
export function createKeyResolverRegistry(
    resolvers: readonly MemoryKeyResolver[] | undefined,
    compile: (condition: ICondition) => Predicate,
) : MemoryKeyRegistry | undefined {
    if (!resolvers || resolvers.length === 0) {
        return undefined;
    }

    let session : Map<object, unknown> | undefined;

    const context : MemoryKeyContext = {
        compile,
        memo: <T>(token: object, build: () => T) : T => {
            if (!session) {
                return build();
            }

            if (!session.has(token)) {
                session.set(token, build());
            }

            return session.get(token) as T;
        },
    };

    const keyResolverRegistry = new KeyResolverRegistry<MemoryKeyContext, MemoryKeyResolver>(resolvers, {
        context: () => context,
        isRelationPath: () => true,
    });

    return Object.assign(keyResolverRegistry, {
        evaluate: <R>(fn: () => R) : R => {
            if (session) {
                return fn();
            }

            session = new Map();

            try {
                return fn();
            } finally {
                session = undefined;
            }
        },
    });
}

/**
 * The scoped key a resolver claims `name` as, undefined for a property
 * path.
 *
 * @internal
 */
export function claimKey(
    keyResolverRegistry: MemoryKeyRegistry,
    name: string,
) : ScopedKey | undefined {
    const resolved = keyResolverRegistry.resolve(name);

    return resolved.resolver ? resolved.key : undefined;
}

/**
 * The relation path a pick of a property path narrows: the record the
 * picked property is read from (split at the dots only, as the
 * projection splits a pick).
 */
function pickScope(name: string) : string {
    return name.split('.').slice(0, -1).join('.');
}

/**
 * Ask each key resolver for the loads of a record read, by the rules
 * every adapter shares:
 *
 * - The root is read without a fieldset unless the fieldset includes a
 *   field; an included relation unless the fieldset includes a field
 *   read from its records (a property of it or a claimed key of it). A
 *   resolver loads every name it serves as a closed set in a scope read
 *   without a fieldset.
 * - A claimed key of a relation (`user.locale`) loads for that relation
 *   even without an include; a relation only filtered by loads nothing.
 *   An include of a claimed key is refused before (`assertKeyUsage()`).
 *
 * The records keep every property, so no reference is appended.
 *
 * @internal
 */
export function planKeyLoads(
    keyResolverRegistry: MemoryKeyRegistry,
    fields: IField[],
    relations: IRelation[],
) : MemoryKeyLoadItem[] {
    const keyClaims : KeyClaim<MemoryKeyResolver>[] = [];
    const narrowed = new Set<string>();

    for (const field of fields) {
        const exclude = field.operator === FieldOperator.EXCLUDE;
        const { key, resolver } = keyResolverRegistry.resolve(field.name);

        if (resolver) {
            keyClaims.push({
                resolver,
                key: {
                    ...key,
                    ...(exclude ? { excluded: true } : {}),
                    ...(field.nameSuffixCondition ? { nameSuffixCondition: field.nameSuffixCondition } : {}),
                },
            });
        }

        if (!exclude) {
            narrowed.add('');
            narrowed.add(resolver ? key.scope : pickScope(field.name));
        }
    }

    const scopes : string[] = narrowed.has('') ? [] : [''];
    const addScope = (path: string) => {
        if (!narrowed.has(path) && !scopes.includes(path)) {
            scopes.push(path);
        }
    };

    for (const relation of relations) {
        const segments = toIssuePath(relation.name);

        // the projection keeps every relation on the way to an included
        // one whole, unless the fieldset narrows it.
        for (let i = 1; i <= segments.length; i++) {
            addScope(segments.slice(0, i).join('.'));
        }
    }

    const items : MemoryKeyLoadItem[] = [];

    for (const resolver of keyResolverRegistry.resolvers) {
        const keys = keyClaims
            .filter((keyClaim) => keyClaim.resolver === resolver)
            .map((keyClaim) => keyClaim.key);

        for (const load of resolver.planLoads({ keys, scopes }, keyResolverRegistry.context())) {
            // the records keep every property: any path is one of them.
            assertKeyLoad(load, typeof load.fetch === 'function', () => true);

            items.push({ resolver, load });
        }
    }

    return items;
}

type CloneNode = Map<string, CloneNode>;

/**
 * Shallow-copy `input` along the paths of `node`: objects keep their
 * prototype, arrays are copied element-wise, anything else is kept.
 */
function cloneAlong(input: unknown, node: CloneNode) : unknown {
    if (Array.isArray(input)) {
        return input.map((element) => cloneAlong(element, node));
    }

    if (!isObject(input)) {
        return input;
    }

    const output = Object.assign(Object.create(Object.getPrototypeOf(input)), input) as ObjectLiteral;

    node.forEach((child, segment) => {
        if (isPropertySet(output, segment)) {
            output[segment] = cloneAlong(output[segment], child);
        }
    });

    return output;
}

function refuseAsync(pending: PromiseLike<unknown>) : never {
    void Promise.resolve(pending).catch(() => undefined);

    throw AdapterError.featureUnsupported(
        'key-resolver:async-mount',
        'A key resolver fetched or mounted asynchronously: use applyAsync() or applyQueryAsync().',
    );
}

/**
 * Compile the loads of a record read into a step mounting them onto a
 * page of records: copies of the records (along every scope a load
 * mounts onto, so the input is never mutated, and a record two scopes
 * reach is copied for each) with the loaded keys mounted, one load after
 * the other in plan order, each fetching the rows of the references its
 * scope carries once the earlier loads mounted (a load without `fetch`,
 * or without references, mounts with no rows). Undefined when the read
 * loads nothing.
 *
 * @internal
 */
export function createKeyMounter<T>(items: MemoryKeyLoadItem[]) : KeyMounter<T> | undefined {
    if (items.length === 0) {
        return undefined;
    }

    const root : CloneNode = new Map();

    for (const { load } of items) {
        let node = root;

        for (const segment of load.scope.length > 0 ? toIssuePath(load.scope) : []) {
            let child = node.get(segment);

            if (!child) {
                child = new Map();
                node.set(segment, child);
            }

            node = child;
        }
    }

    // the records of the load's scope, and the rows of their references.
    const prepare = (output: ObjectLiteral[], { load }: MemoryKeyLoadItem) => {
        const entities = collectScopeRecords(output, load.scope);
        // a reference column is read by its path, as every other adapter
        // reads it: an embedded primary key is a nested property.
        const index = new ReferenceIndex(load.reference, (record, key) => resolvePath(record, key));
        const ids = index.collect(entities);
        const rows : MaybeAsync<ObjectLiteral[]> = ids.length > 0 && load.fetch ?
            load.fetch(ids) :
            [];

        return {
            entities,
            referenceOf: (record: ObjectLiteral) => index.of(record),
            rows,
        };
    };

    return {
        mount: (records) => {
            const output = records.map((record) => cloneAlong(record, root)) as ObjectLiteral[];

            for (const item of items) {
                const {
                    entities,
                    referenceOf,
                    rows,
                } = prepare(output, item);

                if (isPromiseLike(rows)) {
                    refuseAsync(rows);
                }

                const pending = item.resolver.mount(entities, {
                    load: item.load,
                    rows,
                    referenceOf,
                });

                if (isPromiseLike(pending)) {
                    refuseAsync(pending);
                }
            }

            return output as T[];
        },
        mountAsync: async (records) => {
            const output = records.map((record) => cloneAlong(record, root)) as ObjectLiteral[];

            for (const item of items) {
                const {
                    entities,
                    referenceOf,
                    rows,
                } = prepare(output, item);

                await item.resolver.mount(entities, {
                    load: item.load,
                    rows: await rows,
                    referenceOf,
                });
            }

            return output as T[];
        },
    };
}
