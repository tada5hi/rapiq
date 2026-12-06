/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ConditionPlan,
    ICondition,
    IKeyResolver,
    KeyDeclaration,
    KeyLoadRequest,
    ObjectLiteral,
    SchemaKey,
} from '@rapiq/core';
import {
    AdapterError,
    isObject,
    isPromiseLike,
    isWildcardKey,
} from '@rapiq/core';
import type { KeyLoaded } from '../keys/types';
import { normalizeReference } from '../keys/reference';
import type { KeyValueMount } from '../key-value/mount';
import { flatKeyValueMount, isKeyValueMountName, prefixKeyValueMount } from '../key-value/mount/module';
import { assertKeyValueOverlap } from '../key-value/overlap';
import { selectKeyValueRead } from '../key-value/select';
import type { KeyValueSelection } from '../key-value/types';
import type { DeclaredKeyLoad } from './types';

/**
 * The brand of a declared key resolver, shared by every copy of the
 * package.
 */
const DECLARED_KEY_RESOLVER = Symbol.for('@rapiq/adapter-kit/declared-key-resolver');

/**
 * The resolver of each declaration: one per declaration object, shared
 * by every registry, so a read finds the resolver the adapter
 * registered.
 */
const resolvers = new WeakMap<KeyDeclaration, DeclaredKeyResolver>();

/**
 * How a declared key mounts onto its records: one flat property, or a
 * map under the prefix of a `'<prefix>.*'` name.
 */
export function createKeyDeclarationMount(declaration: KeyDeclaration) : KeyValueMount {
    const { name } = declaration;

    return isWildcardKey(name) ?
        prefixKeyValueMount(name.substring(0, name.length - 2)) :
        flatKeyValueMount([name]);
}

/**
 * Whether `input` is a declared key resolver, of this or another copy of
 * the package.
 *
 * @internal
 */
export function isDeclaredKeyResolver(input: unknown) : input is DeclaredKeyResolver {
    return isObject(input) && (input as Record<symbol, unknown>)[DECLARED_KEY_RESOLVER] === true;
}

/**
 * The mount of the names a resolver serves: a declared key's, or a
 * key-value source's (a key table, key rows or key relation resolver);
 * undefined for any other resolver.
 *
 * @internal
 */
export function readKeyValueMount(resolver: unknown) : KeyValueMount | undefined {
    if (isDeclaredKeyResolver(resolver)) {
        return resolver.keyMount;
    }

    const source = isObject(resolver) ? (resolver as { source?: unknown }).source : undefined;
    const mount = isObject(source) ? (source as { mount?: unknown }).mount : undefined;

    return isObject(mount) && typeof (mount as Partial<KeyValueMount>).resolve === 'function' ?
        mount as KeyValueMount :
        undefined;
}

/**
 * A key declared independently of any adapter (`computedKey()`,
 * `remoteKey()` of `@rapiq/core`), interpreted once for every adapter:
 * a load reading the columns a computed key `requires` and mounting what
 * `compute` answers, or a load reading the `reference` of the records
 * and mounting what `fetch` answers for each reference (`id` unless the
 * declaration names one). The keys mount like those of a key-value
 * source: a requested flat name without a value as `null`, a prefix as
 * a map of its requested keys (`{}` without any). A computed key with a
 * `filter` answers the condition a filter leaf on it stands for
 * (`IKeyResolver.condition`); any other declared key is unfilterable.
 *
 * @internal
 */
export class DeclaredKeyResolver implements IKeyResolver<unknown, never, DeclaredKeyLoad[], KeyLoaded<DeclaredKeyLoad>> {
    readonly [DECLARED_KEY_RESOLVER] = true;

    readonly declaration: KeyDeclaration;

    readonly keyMount: KeyValueMount;

    /**
     * The condition a filter leaf on the key stands for: only on a
     * computed key declaring a `filter`.
     */
    readonly condition?: (key: SchemaKey, plan: ConditionPlan) => ICondition | undefined;

    constructor(declaration: KeyDeclaration) {
        this.declaration = declaration;
        this.keyMount = createKeyDeclarationMount(declaration);

        if (declaration.kind !== 'computed' || !declaration.filter) {
            return;
        }

        const filter = declaration.filter.bind(declaration);

        this.condition = (_key, plan) => filter(plan);
    }

    has(key: SchemaKey) : boolean {
        return isKeyValueMountName(this.keyMount, key.name);
    }

    /**
     * Refuse, when the adapter is constructed, a declaration serving a
     * name another declaration, or a key-value source, of its schema
     * serves (`featureUnsupported('key-value:overlap')`).
     */
    validate(resolvers: readonly IKeyResolver<any, any, any, any>[]) : void {
        const mounts = [this.keyMount];

        for (const resolver of resolvers) {
            const mount = (resolver as unknown) === this ? undefined : readKeyValueMount(resolver);

            if (mount) {
                mounts.push(mount);
            }
        }

        assertKeyValueOverlap(mounts);
    }

    planLoads(request: KeyLoadRequest) : DeclaredKeyLoad[] {
        const selection = selectKeyValueRead(this.keyMount, request);

        if (!selection) {
            return [];
        }

        const { declaration } = this;

        if (declaration.kind === 'computed') {
            return [{
                requires: [...declaration.requires || []],
                selection,
                ...(selection.names ? { names: selection.names } : {}),
            }];
        }

        const { reference = 'id' } = declaration;

        return [{
            reference: typeof reference === 'string' ? reference : [...reference],
            selection,
            ...(selection.names ? { names: selection.names } : {}),
            fetch: (references) => {
                const answer = declaration.fetch(references);

                return isPromiseLike(answer) ?
                    Promise.resolve(answer).then((map) => toRows(map)) :
                    toRows(answer);
            },
        }];
    }

    mount(entities: ObjectLiteral[], loaded: KeyLoaded<DeclaredKeyLoad>) : void {
        const { selection } = loaded.load;
        const { declaration } = this;

        if (declaration.kind === 'computed') {
            for (const entity of entities) {
                this.apply(entity, selection, declaration.compute(entity), loaded.round);
            }

            return;
        }

        const values = new Map<unknown, unknown>();

        for (const row of loaded.rows) {
            values.set(normalizeReference(row.reference), row.value);
        }

        for (const entity of entities) {
            const reference = loaded.referenceOf(entity);
            const value = reference === null || typeof reference === 'undefined' ?
                undefined :
                values.get(normalizeReference(reference));

            this.apply(entity, selection, value, loaded.round);
        }
    }

    /**
     * Mount the value of the key on `entity`, restricted to the selected
     * names and without the excluded ones.
     *
     * @internal
     */
    protected apply(
        entity: ObjectLiteral,
        selection: KeyValueSelection,
        value: unknown,
        round: WeakSet<ObjectLiteral> | undefined,
    ) : void {
        // no prototype: a key such as `__proto__` stays an own property.
        const values : Record<string, unknown> = Object.create(null);

        if (typeof this.keyMount.prefix === 'undefined') {
            for (const name of selection.names || []) {
                values[name] = value ?? null;
            }
        } else if (isObject(value)) {
            for (const [name, item] of Object.entries(value)) {
                const selected = !selection.names || selection.names.includes(name);
                const excluded = !!selection.excluded && selection.excluded.includes(name);

                if (selected && !excluded) {
                    values[name] = item;
                }
            }
        }

        this.keyMount.apply(entity, values, round);
    }
}

/**
 * The rows of a fetch: one per reference of the map it answered.
 */
function toRows(map: Map<unknown, unknown>) : ObjectLiteral[] {
    if (!(map instanceof Map)) {
        throw AdapterError.featureUnsupported(
            'key-declaration:fetch',
            'The fetch of a remote key answered no Map of the values per reference.',
        );
    }

    return [...map].map(([reference, value]) => ({ reference, value }));
}

/**
 * The resolver of a declared key, the same for every registry.
 *
 * @internal
 */
export function interpretKeyDeclaration(declaration: KeyDeclaration) : DeclaredKeyResolver {
    let resolver = resolvers.get(declaration);

    if (!resolver) {
        resolver = new DeclaredKeyResolver(declaration);
        resolvers.set(declaration, resolver);
    }

    return resolver;
}
