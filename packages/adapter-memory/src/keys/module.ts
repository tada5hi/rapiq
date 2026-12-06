/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoadPlanItem, PathKey } from '@rapiq/adapter-kit';
import {
    KeyResolverRegistry,
    ReferenceIndex,
    assertKeyLoad,
    collectPathRecords,
    createKeySchemaLookup,
} from '@rapiq/adapter-kit';
import type {
    ICondition,
    IField,
    IQuery,
    IRelation,
    KeyClaim,
    KeyResolverMap,
    MaybeAsync,
    ObjectLiteral,
    SchemaRegistry,
} from '@rapiq/core';
import {
    AdapterError,
    FieldOperator,
    isObject,
    isPromiseLike,
    isPropertySet,
    toIssuePath,
} from '@rapiq/core';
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
 * The key resolvers of a compiled query or filter, by the schema whose
 * records they serve, reading the schema of each relation path through
 * `schemaOf` (none: the query carries no schema information). Memory
 * knows no relations ahead: every dotted head of a key may be a relation
 * path, so a key reads at the path whose schema's resolvers claim it.
 * Undefined without resolvers.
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
    resolvers: KeyResolverMap<MemoryKeyResolver> | undefined,
    compile: (condition: ICondition) => Predicate,
    schemaOf: ((path: string) => string | undefined) | undefined,
) : MemoryKeyRegistry | undefined {
    const empty = !resolvers || Object.values(resolvers).every((items) => items.length === 0);

    if (empty) {
        return undefined;
    }

    let session : Map<object, unknown> | undefined;

    const memo = <T>(token: object, build: () => T) : T => {
        if (!session) {
            return build();
        }

        if (!session.has(token)) {
            session.set(token, build());
        }

        return session.get(token) as T;
    };

    const keyResolverRegistry = new KeyResolverRegistry<MemoryKeyContext, MemoryKeyResolver>(resolvers, {
        context: (path) => ({
            compile, 
            memo, 
            path, 
        }),
        isRelationPath: () => true,
        ...(schemaOf ? { schemaOf } : {}),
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
 * The schema lookup of a read: the schema `query` was parsed against,
 * else the one `options` names for a query built by hand; undefined
 * without either.
 *
 * @internal
 */
export function readSchemaLookup(
    query: IQuery | undefined,
    options: { schema?: string, registry?: SchemaRegistry },
) : ((path: string) => string | undefined) | undefined {
    return createKeySchemaLookup(query, options.schema ? {
        schema: options.schema,
        ...(options.registry ? { registry: options.registry } : {}),
    } : undefined);
}

/**
 * The relation path and the name relative to its records `name` reads
 * as when a resolver claims it, undefined for a property path.
 *
 * @internal
 */
export function claimKey(
    keyResolverRegistry: MemoryKeyRegistry,
    name: string,
) : PathKey | undefined {
    const resolved = keyResolverRegistry.resolve(name);

    return resolved.resolver ? { path: resolved.path, name: resolved.name } : undefined;
}

/**
 * The relation path a pick of a property path narrows: the record the
 * picked property is read from (split at the dots only, as the
 * projection splits a pick).
 */
function pickPath(name: string) : string {
    return name.split('.').slice(0, -1).join('.');
}

/**
 * Ask the key resolvers for the loads of a record read, at every
 * relation path the schema they serve appears at, by the rules every
 * adapter shares:
 *
 * - The root is read without a fieldset unless the fieldset includes a
 *   field; an included relation unless the fieldset includes a field
 *   read from its records (a property of it or a claimed key of it). A
 *   resolver loads every name it serves as a closed set at a path read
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
        const resolved = keyResolverRegistry.resolve(field.name);

        if (resolved.key) {
            keyClaims.push({
                resolver: resolved.resolver,
                key: {
                    ...resolved.key,
                    ...(exclude ? { excluded: true } : {}),
                    ...(field.nameSuffixCondition ? { nameSuffixCondition: field.nameSuffixCondition } : {}),
                },
                path: resolved.path,
            });
        }

        if (!exclude) {
            narrowed.add('');
            narrowed.add(resolved.key ? resolved.path : pickPath(field.name));
        }
    }

    const whole : string[] = narrowed.has('') ? [] : [''];
    const addPath = (path: string) => {
        if (!narrowed.has(path) && !whole.includes(path)) {
            whole.push(path);
        }
    };

    for (const relation of relations) {
        const segments = toIssuePath(relation.name);

        // the projection keeps every relation on the way to an included
        // one whole, unless the fieldset narrows it.
        for (let i = 1; i <= segments.length; i++) {
            addPath(segments.slice(0, i).join('.'));
        }
    }

    return keyResolverRegistry.planLoads<MemoryKeyLoad>(keyClaims, whole, (load, path) => {
        // the records keep every property: any path is one of them.
        assertKeyLoad(load, typeof load.fetch === 'function', path, () => true);
    });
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
 * page of records: copies of the records (along every path a load
 * mounts onto, so the input is never mutated, and a record two paths
 * reach is copied for each) with the loaded keys mounted, one load after
 * the other in plan order, each fetching the rows of the references its
 * records carry once the earlier loads mounted (a load without `fetch`,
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

    for (const { path } of items) {
        let node = root;

        for (const segment of path.length > 0 ? toIssuePath(path) : []) {
            let child = node.get(segment);

            if (!child) {
                child = new Map();
                node.set(segment, child);
            }

            node = child;
        }
    }

    // the records at the load's path, and the rows of their references.
    const prepare = (output: ObjectLiteral[], { load, path }: MemoryKeyLoadItem) => {
        const entities = collectPathRecords(output, path);
        // a reference column is read by its path, as every other adapter
        // reads it: an embedded primary key is a nested property, an
        // escaped dot part of one name.
        const index = new ReferenceIndex(load.reference);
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
