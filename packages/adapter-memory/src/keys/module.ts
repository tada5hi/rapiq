/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyLoadPlanItem } from '@rapiq/adapter-kit';
import { KeyResolverSet, collectScopeRecords } from '@rapiq/adapter-kit';
import type {
    ICondition,
    IField,
    IRelation,
    KeyRead,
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
import { resolveProperty } from '../helpers';
import type { Predicate } from '../types';
import type {
    MemoryKeyContext,
    MemoryKeyLoad,
    MemoryKeyResolver,
    MemoryKeySet,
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
export function createKeyResolverSet(
    resolvers: readonly MemoryKeyResolver[] | undefined,
    compile: (condition: ICondition) => Predicate,
) : MemoryKeySet | undefined {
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

    const set = new KeyResolverSet<MemoryKeyContext, MemoryKeyResolver>(resolvers, {
        context: () => context,
        isRelationPath: () => true,
    });

    return Object.assign(set, {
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
    keys: MemoryKeySet,
    name: string,
) : ScopedKey | undefined {
    const resolved = keys.resolve(name);

    return resolved.resolver ? resolved.key : undefined;
}

type KeyResolverRead = {
    resolver: MemoryKeyResolver,
    read: KeyRead,
};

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
 * - An include of a claimed name reads it whole without narrowing the
 *   root, unless the fieldset names keys below it.
 *
 * The records keep every property, so no parent key is appended.
 *
 * @internal
 */
export function planKeyLoads(
    keys: MemoryKeySet,
    fields: IField[],
    relations: IRelation[],
) : MemoryKeyLoadItem[] {
    const reads : KeyResolverRead[] = [];
    const narrowed = new Set<string>();

    for (const field of fields) {
        const exclude = field.operator === FieldOperator.EXCLUDE;
        const { key, resolver } = keys.resolve(field.name);

        if (resolver) {
            reads.push({
                resolver,
                read: {
                    ...key,
                    ...(exclude ? { exclude: true } : {}),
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
        for (let i = 1; i < segments.length; i++) {
            const path = segments.slice(0, i).join('.');

            if (!keys.resolve(path).resolver) {
                addScope(path);
            }
        }

        const { key, resolver } = keys.resolve(relation.name);

        if (!resolver) {
            addScope(relation.name);

            continue;
        }

        // the fieldset names keys below the include: those are read.
        const named = reads.some((item) => item.resolver === resolver &&
            !item.read.exclude &&
            item.read.scope === key.scope &&
            item.read.name.startsWith(`${key.name}.`));

        if (!named) {
            reads.push({ resolver, read: { scope: key.scope, name: key.name } });
        }
    }

    const items : MemoryKeyLoadItem[] = [];

    for (const resolver of keys.resolvers) {
        const request = reads
            .filter((item) => item.resolver === resolver)
            .map((item) => item.read);

        for (const load of resolver.load({ keys: request, scopes }, keys.context())) {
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

/**
 * Compile the loads of a record read into a step mounting them onto a
 * page of records: copies of the records (along every scope a load
 * mounts onto, so the input is never mutated, and a record two scopes
 * reach is copied for each) with the loaded keys mounted, each load
 * reading the rows of the parent ids of its scope when it runs. Undefined
 * when the read loads nothing. A resolver's mount must answer
 * synchronously; a Promise is refused with
 * `featureUnsupported('key-resolver:async-mount')`.
 *
 * @internal
 */
export function createKeyMounter<T>(items: MemoryKeyLoadItem[]) : ((records: T[]) => T[]) | undefined {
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

    return (records) => {
        const output = records.map((record) => cloneAlong(record, root)) as ObjectLiteral[];

        for (const { resolver, load } of items) {
            const entities = collectScopeRecords(output, load.scope);
            const parentOf = (record: ObjectLiteral) => resolveProperty(record, load.parentKey);
            const ids = new Set<unknown>();

            for (const entity of entities) {
                const id = parentOf(entity);

                if (id !== null && typeof id !== 'undefined') {
                    ids.add(id);
                }
            }

            const pending = resolver.mount(entities, {
                load,
                rows: ids.size > 0 ? load.read([...ids]) : [],
                parentOf,
            });

            if (isPromiseLike(pending)) {
                void Promise.resolve(pending).catch(() => undefined);

                throw AdapterError.featureUnsupported('key-resolver:async-mount');
            }
        }

        return output as T[];
    };
}
