/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IField,
    IQuery,
    KeyRead,
    MaybeAsync,
    ObjectLiteral,
} from '@rapiq/core';
import {
    AdapterError,
    FieldOperator,
    isObject,
    isPromiseLike,
    toIssuePath,
} from '@rapiq/core';
import type { KeyResolverSet } from '../keys';
import { collectScopeRecords } from '../keys';
import type {
    KeyRelationHydrate,
    KeyRelationLoadItem,
    KeyRelationResolver,
} from './types';

type KeyResolverRead<RESOLVER> = {
    resolver: RESOLVER,
    read: KeyRead,
};

function join(base: string, path: string) : string {
    return base ? `${base}.${path}` : path;
}

/**
 * The relation path a pick of a field narrows: the level the picked
 * field is read from.
 */
function pickScope(name: string) : string {
    return toIssuePath(name).slice(0, -1).join('.');
}

/**
 * Ask each key resolver of a backend nesting relations (prisma,
 * drizzle) for the loads of a record read, by the rules every adapter
 * shares:
 *
 * - A level (the root, or an included relation of `relationPaths`) is
 *   read without a fieldset unless the fieldset picks a field of it (a
 *   column or a claimed key). A resolver loads every name it serves as a
 *   closed set at a level read without a fieldset.
 * - A claimed key of a relation (`user.locale`) loads for that relation
 *   even without an include; a relation only filtered by loads nothing.
 * - An include of a claimed name (`relationPaths` leaves it out) reads
 *   it whole without narrowing its level, unless the fieldset names
 *   keys below it.
 *
 * The relation of rows of a load is the load's own: a query requesting
 * it itself (an include of it, or a field below it), or a `base`
 * selecting it (`isSelected(scope, relation)`), is refused with
 * `featureUnsupported('key-value:relation-selected')`, since the load
 * would replace the caller's selection and `hydrate` remove it.
 */
export function planKeyRelationLoads<CONTEXT, RESOLVER extends KeyRelationResolver<CONTEXT>>(
    keys: KeyResolverSet<CONTEXT, RESOLVER>,
    query: Pick<IQuery, 'fields' | 'relations'>,
    relationPaths: string[],
    isSelected: (scope: string, relation: string) => boolean = () => false,
) : KeyRelationLoadItem<RESOLVER>[] {
    const fields = query.fields.value as IField[];
    const reads : KeyResolverRead<RESOLVER>[] = [];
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

    for (const relation of query.relations.value) {
        const { key, resolver } = keys.resolve(relation.name);

        if (!resolver) {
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

    const scopes = ['', ...relationPaths].filter((scope) => !narrowed.has(scope));

    const requests = (path: string) => relationPaths.some((item) => item === path || item.startsWith(`${path}.`)) ||
        fields.some((field) => field.operator !== FieldOperator.EXCLUDE &&
            (field.name === path || field.name.startsWith(`${path}.`)));

    const items : KeyRelationLoadItem<RESOLVER>[] = [];

    for (const resolver of keys.resolvers) {
        const request = reads
            .filter((item) => item.resolver === resolver)
            .map((item) => item.read);

        for (const load of resolver.load({ keys: request, scopes }, keys.context())) {
            if (requests(join(load.scope, load.relation)) || isSelected(load.scope, load.relation)) {
                throw AdapterError.featureUnsupported('key-value:relation-selected');
            }

            items.push({ resolver, load });
        }
    }

    return items;
}

/**
 * Compile the loads of a record read into the `hydrate` step of an
 * execute result: each load mounts onto the records of its scope reached
 * from the root records, one after the other; the relations of rows are
 * removed once every load has mounted. Records it hydrated before are
 * skipped, so a repeated call never mounts again from relations it
 * already removed.
 */
export function createKeyRelationHydrate<RESOLVER extends KeyRelationResolver>(
    items: KeyRelationLoadItem<RESOLVER>[],
) : KeyRelationHydrate {
    if (items.length === 0) {
        return () => undefined;
    }

    const hydrated = new WeakSet<ObjectLiteral>();

    return (input) : MaybeAsync<void> => {
        const records = input.filter((record) => isObject(record) && !hydrated.has(record));

        if (records.length === 0) {
            return undefined;
        }

        records.forEach((record) => hydrated.add(record));

        const runs = items.map((item) => ({ item, entities: collectScopeRecords(records, item.load.scope) }));
        const settle = () => {
            for (const { item, entities } of runs) {
                for (const entity of entities) {
                    delete entity[item.load.relation];
                }
            }
        };

        let pending : Promise<unknown> | undefined;

        for (const { item, entities } of runs) {
            const mount = () => item.resolver.mount(entities, { load: item.load });

            if (pending) {
                pending = pending.then(mount);

                continue;
            }

            const output = mount();

            if (isPromiseLike(output)) {
                pending = Promise.resolve(output);
            }
        }

        if (pending) {
            return pending.then(settle);
        }

        settle();

        return undefined;
    };
}
