/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IField,
    IQuery,
    KeyClaim,
    MaybeAsync,
    ObjectLiteral,
} from '@rapiq/core';
import {
    AdapterError,
    FieldOperator,
    ITSELF,
    collectConditionFields,
    isObject,
    isPromiseLike,
} from '@rapiq/core';
import type { KeyLoadAppendedKey, KeyResolverRegistry } from '../keys';
import { assertKeyLoad, collectScopeRecords } from '../keys';
import { restoreKey, stripKey } from '../keys/parent';
import type {
    KeyRelationHydrator,
    KeyRelationLoadItem,
    KeyRelationResolver,
} from './types';

function join(base: string, path: string) : string {
    return base ? `${base}.${path}` : path;
}

/**
 * The relation path a pick of a field narrows: the level the picked
 * field is read from (split at the dots only, as the selection builders
 * split a field name).
 */
function pickScope(name: string) : string {
    return name.split('.').slice(0, -1).join('.');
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
 *   An include of a claimed key is refused before (`assertKeyUsage()`).
 *
 * The relation of rows of a load is the load's own: a query requesting
 * it itself (an include of it, a field below it, or a field condition
 * reading it), or a `base` selecting it (`isSelected(scope, relation)`),
 * is refused with `featureUnsupported('key-value:relation-selected')`,
 * since the load would replace the caller's selection (a condition
 * would see only the rows of the requested names) and `hydrate` remove
 * it. The refusal of an include or a field the request named carries an
 * issue trace at it (a 400, `AdapterError.keyResolverRelationSelected`);
 * a field condition's and the base's are the server's own (a 500). A
 * load without a relation selects none. A load requiring a column that
 * is no field of its records is refused (`key-load:requires`).
 */
export function planKeyRelationLoads<CONTEXT, RESOLVER extends KeyRelationResolver<CONTEXT>>(
    keyResolverRegistry: KeyResolverRegistry<CONTEXT, RESOLVER>,
    query: Pick<IQuery, 'fields'>,
    relationPaths: string[],
    isSelected: (scope: string, relation: string) => boolean = () => false,
) : KeyRelationLoadItem<RESOLVER>[] {
    const fields = query.fields.value as IField[];
    const keyClaims : KeyClaim<RESOLVER>[] = [];
    const narrowed = new Set<string>();
    // the paths a field condition reads, from the record its field is
    // read from.
    const operands : string[] = [];

    for (const field of fields) {
        const exclude = field.operator === FieldOperator.EXCLUDE;
        const { key, resolver } = keyResolverRegistry.resolve(field.name);

        if (field.condition && !exclude) {
            const scope = resolver ? key.scope : pickScope(field.name);

            for (const operand of collectConditionFields(field.condition)) {
                if (operand !== ITSELF) {
                    operands.push(join(scope, operand));
                }
            }
        }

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

    const scopes = ['', ...relationPaths].filter((scope) => !narrowed.has(scope));

    const covers = (path: string, item: string) => item === path || item.startsWith(`${path}.`);

    // the request selecting the relation itself is the client's to fix
    // (a 400); a field condition and the caller's base are the server's.
    const assertNotSelected = (scope: string, relation: string) => {
        const path = join(scope, relation);
        const include = relationPaths.find((item) => covers(path, item));

        if (typeof include !== 'undefined') {
            throw AdapterError.keyResolverRelationSelected('relations', include);
        }

        const field = fields.find((item) => item.operator !== FieldOperator.EXCLUDE && covers(path, item.name));

        if (field) {
            throw AdapterError.keyResolverRelationSelected('fields', field.name);
        }

        const operand = operands.some((item) => covers(path, item));

        if (operand || isSelected(scope, relation)) {
            throw AdapterError.featureUnsupported('key-value:relation-selected');
        }
    };

    const items : KeyRelationLoadItem<RESOLVER>[] = [];

    for (const resolver of keyResolverRegistry.resolvers) {
        const keys = keyClaims
            .filter((keyClaim) => keyClaim.resolver === resolver)
            .map((keyClaim) => keyClaim.key);

        for (const load of resolver.planLoads({ keys, scopes }, keyResolverRegistry.context())) {
            // a load reads the rows of its relation off the records: it
            // correlates on no parent key.
            assertKeyLoad(load, false);

            if (typeof load.relation !== 'undefined') {
                assertNotSelected(load.scope, load.relation);
            }

            items.push({ resolver, load });
        }
    }

    return items;
}

/**
 * The rows of the relation `relation` read off `entities` (an array of a
 * to-many relation, the object of a to-one), with the record each row
 * was read off.
 */
function readRelationRows(entities: ObjectLiteral[], relation: string | undefined) : {
    rows: ObjectLiteral[],
    parents: Map<ObjectLiteral, ObjectLiteral>,
} {
    const rows : ObjectLiteral[] = [];
    const parents = new Map<ObjectLiteral, ObjectLiteral>();

    if (typeof relation === 'undefined') {
        return { rows, parents };
    }

    for (const entity of entities) {
        const value = entity[relation];
        const elements = Array.isArray(value) ? value : [value];

        for (const element of elements) {
            if (isObject(element)) {
                rows.push(element);
                parents.set(element, entity);
            }
        }
    }

    return { rows, parents };
}

/**
 * Compile the loads of a record read into the `hydrate` step of an
 * execute result: each load mounts onto the records of its scope reached
 * from the root records, one after the other, with the rows of its
 * relation read off them (`KeyRelationLoaded`); the relations of rows
 * and the fields `appended` to the selection only for the loads (a
 * load's `requires` the fieldset did not pick) are removed once every
 * load has mounted. A record is hydrated once every load mounted onto
 * it and both are removed: a repeated call skips it, a call overlapping
 * one in progress waits for that one and then hydrates what it left. A
 * mount failing (a throw or a rejection) fails the call and removes
 * both from its records as well, so a caller answering them anyway
 * leaks neither; a later call puts them back and mounts only the loads
 * that did not mount onto them yet.
 */
export function createKeyRelationHydrator<RESOLVER extends KeyRelationResolver>(
    items: KeyRelationLoadItem<RESOLVER>[],
    appended: KeyLoadAppendedKey[] = [],
) : KeyRelationHydrator {
    if (items.length === 0) {
        return () => undefined;
    }

    const hydrated = new WeakSet<ObjectLiteral>();
    // per load, the records it mounted onto.
    const mounted = items.map(() => new WeakSet<ObjectLiteral>());
    const running = new WeakMap<ObjectLiteral, Promise<unknown>>();
    // what a hydrate removes from the records of a scope: the relations
    // of rows, then the appended fields; a failed call keeps their
    // values here for the retry.
    const removed : KeyLoadAppendedKey[] = [
        ...items
            .filter(({ load }) => typeof load.relation !== 'undefined')
            .map(({ load }) => ({ scope: load.scope, key: load.relation as string })),
        ...appended,
    ];
    const dropped = new WeakMap<ObjectLiteral, ObjectLiteral>();
    const strip = (targets: ObjectLiteral[]) => {
        for (const { scope, key } of removed) {
            for (const entity of collectScopeRecords(targets, scope)) {
                stripKey(entity, key, dropped);
            }
        }
    };

    const hydrate : KeyRelationHydrator = (input) : MaybeAsync<void> => {
        const records = new Set<ObjectLiteral>();
        const waits = new Set<Promise<unknown>>();

        for (const record of input) {
            if (!isObject(record) || hydrated.has(record)) {
                continue;
            }

            const pending = running.get(record);

            if (pending) {
                waits.add(pending);
            } else {
                records.add(record);
            }
        }

        if (waits.size > 0) {
            return Promise.allSettled(waits).then(() => hydrate(input));
        }

        if (records.size === 0) {
            return undefined;
        }

        const targets = [...records];
        const steps = items.map((item, index) => () : MaybeAsync<void> => {
            const owners = targets.filter((record) => !mounted[index]!.has(record));
            const done = () => owners.forEach((record) => mounted[index]!.add(record));

            if (owners.length === 0) {
                return undefined;
            }

            const entities = collectScopeRecords(owners, item.load.scope);
            const { rows, parents } = readRelationRows(entities, item.load.relation);
            const output = item.resolver.mount(entities, {
                load: item.load,
                rows,
                recordOf: (row) => parents.get(row),
            });

            if (isPromiseLike(output)) {
                return Promise.resolve(output).then(done);
            }

            done();

            return undefined;
        });
        const settle = () => {
            for (const { scope, key } of removed) {
                for (const entity of collectScopeRecords(targets, scope)) {
                    delete entity[key];
                }
            }

            targets.forEach((record) => hydrated.add(record));
        };

        // a retry reads what a failed call removed.
        for (const { scope, key } of removed) {
            for (const entity of collectScopeRecords(targets, scope)) {
                restoreKey(entity, key, dropped);
            }
        }

        let pending : Promise<unknown> | undefined;

        try {
            for (const step of steps) {
                if (pending) {
                    pending = pending.then(step);

                    continue;
                }

                const output = step();

                if (isPromiseLike(output)) {
                    pending = Promise.resolve(output);
                }
            }
        } catch (error) {
            strip(targets);

            throw error;
        }

        if (!pending) {
            settle();

            return undefined;
        }

        const work = pending.then(settle, (error: unknown) => {
            strip(targets);

            throw error;
        });
        const release = () => targets.forEach((record) => {
            if (running.get(record) === work) {
                running.delete(record);
            }
        });

        targets.forEach((record) => running.set(record, work));

        return work.then(release, (error: unknown) => {
            release();

            throw error;
        });
    };

    return hydrate;
}
