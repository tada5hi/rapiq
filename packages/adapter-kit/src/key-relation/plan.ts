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
    ErrorCode,
    ErrorMessage,
    FieldOperator,
    ITSELF,
    buildIssue,
    collectConditionFields,
    isObject,
    isPromiseLike,
    toIssuePath,
} from '@rapiq/core';
import type { KeyLoadAppendedKey, KeyResolverRegistry } from '../keys';
import { ReferenceIndex, assertKeyLoad, collectPathRecords } from '../keys';
import { readLoadKey, restoreKey, stripKey } from '../keys/reference';
import type {
    KeyRelationHydrator,
    KeyRelationLoad,
    KeyRelationLoadItem,
    KeyRelationLoaded,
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
function pickPath(name: string) : string {
    return name.split('.').slice(0, -1).join('.');
}

/**
 * The relation of rows of a load, requested by the request itself: an
 * include of it (`parameter` `relations`) or a field below it
 * (`fields`), so `key` names the include or the field
 * (`featureUnsupported('key-value:relation-selected')`, traced at the
 * key: the client's to fix, a 400).
 */
function refuseRelationSelected(parameter: 'fields' | 'relations', key: string) : AdapterError {
    const message = ErrorMessage.keyResolverRelationSelected(key);

    return new AdapterError({
        message,
        code: ErrorCode.FEATURE_UNSUPPORTED,
        feature: 'key-value:relation-selected',
        issues: [buildIssue({
            code: ErrorCode.FEATURE_UNSUPPORTED,
            parameter,
            path: toIssuePath(key),
            message,
        })],
    });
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
 * reading it), or a `base` selecting it (`isSelected(path, relation)`),
 * is refused with `featureUnsupported('key-value:relation-selected')`,
 * since the load would replace the caller's selection (a condition
 * would see only the rows of the requested names) and `hydrate` remove
 * it. The refusal of an include or a field the request named carries an
 * issue trace at it (a 400);
 * a field condition's and the base's are the server's own (a 500). A
 * load without a relation selects none. A load requiring a column that
 * is no field of its records is refused (`key-load:requires`), one
 * reading through `fetch` without a reference too
 * (`key-load:reference`), and one reading both a relation and through
 * `fetch` (`key-load:read`).
 */
export function planKeyRelationLoads<CONTEXT, RESOLVER extends KeyRelationResolver<CONTEXT>>(
    keyResolverRegistry: KeyResolverRegistry<CONTEXT, RESOLVER>,
    query: Pick<IQuery, 'fields'>,
    relationPaths: string[],
    isSelected: (path: string, relation: string) => boolean = () => false,
) : KeyRelationLoadItem<RESOLVER>[] {
    const fields = query.fields.value as IField[];
    const keyClaims : KeyClaim<RESOLVER>[] = [];
    const narrowed = new Set<string>();
    // the paths a field condition reads, from the record its field is
    // read from.
    const operands : string[] = [];

    for (const field of fields) {
        const exclude = field.operator === FieldOperator.EXCLUDE;
        const resolved = keyResolverRegistry.resolve(field.name);
        const path = resolved.key ? resolved.path : pickPath(field.name);

        if (field.condition && !exclude) {
            for (const operand of collectConditionFields(field.condition)) {
                if (operand !== ITSELF) {
                    operands.push(join(path, operand));
                }
            }
        }

        if (resolved.key) {
            keyClaims.push({
                resolver: resolved.resolver,
                key: {
                    ...resolved.key,
                    ...(exclude ? { excluded: true } : {}),
                    ...(field.nameSuffixCondition ? { nameSuffixCondition: field.nameSuffixCondition } : {}),
                },
                path,
            });
        }

        if (!exclude) {
            narrowed.add('');
            narrowed.add(path);
        }
    }

    const whole = ['', ...relationPaths].filter((path) => !narrowed.has(path));

    const covers = (path: string, item: string) => item === path || item.startsWith(`${path}.`);

    // the request selecting the relation itself is the client's to fix
    // (a 400); a field condition and the caller's base are the server's.
    const assertNotSelected = (path: string, relation: string) => {
        const target = join(path, relation);
        const include = relationPaths.find((item) => covers(target, item));

        if (typeof include !== 'undefined') {
            throw refuseRelationSelected('relations', include);
        }

        const field = fields.find((item) => item.operator !== FieldOperator.EXCLUDE && covers(target, item.name));

        if (field) {
            throw refuseRelationSelected('fields', field.name);
        }

        const operand = operands.some((item) => covers(target, item));

        if (operand || isSelected(path, relation)) {
            throw AdapterError.featureUnsupported('key-value:relation-selected');
        }
    };

    const items = keyResolverRegistry.planLoads<KeyRelationLoad>(keyClaims, whole, (load, path) => {
        // the rows of a relation are read off the records: only a
        // fetch reads for references.
        assertKeyLoad(load, typeof load.fetch === 'function', path);

        if (!(typeof load.relation !== 'undefined')) {
            return;
        }

        if (typeof load.fetch === 'function') {
            throw AdapterError.featureUnsupported(
                'key-load:read',
                `A load of the records at "${path}" reads both the relation "${load.relation}" and through fetch.`,
            );
        }

        assertNotSelected(path, load.relation);
    });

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
 * execute result: each load mounts onto the records at its path reached
 * from the root records, one after the other, with the rows of its
 * relation read off them, or the rows its `fetch` read for their
 * references (skipped without references), once the earlier loads
 * mounted (`KeyRelationLoaded`); the relations of rows and the fields
 * `appended` to the selection only for the loads (a load's reference
 * and `requires` the fieldset did not pick) are removed once every load
 * has mounted. A record is hydrated once every load mounted onto
 * it and both are removed: a repeated call skips it, and a record of a
 * relation that two root records share takes each load once. A call made
 * while another is in progress waits for that one and then hydrates
 * what it left, since the records of both may share a record of a
 * relation whose appended fields a pending mount still reads. A read or a
 * mount failing (a throw or a rejection) fails the call and removes both
 * from its records as well, so a caller answering them anyway leaks
 * neither; a later call puts them back and reads and mounts only the
 * loads that did not mount onto them yet.
 */
export function createKeyRelationHydrator<RESOLVER extends KeyRelationResolver>(
    items: KeyRelationLoadItem<RESOLVER>[],
    appended: KeyLoadAppendedKey[] = [],
) : KeyRelationHydrator {
    if (items.length === 0) {
        return () => undefined;
    }

    const hydrated = new WeakSet<ObjectLiteral>();
    // per load, the records at its path it mounted onto.
    const mounted = items.map(() => new WeakSet<ObjectLiteral>());
    // the call in progress.
    let running : Promise<unknown> | undefined;
    // what a hydrate removes from the records at a path: the relations
    // of rows, then the appended fields; a failed call keeps their
    // values here for the retry.
    const removed : KeyLoadAppendedKey[] = [
        ...items
            .filter(({ load }) => typeof load.relation !== 'undefined')
            .map(({ load, path }) => ({ path, key: load.relation as string })),
        ...appended,
    ];
    const dropped = new WeakMap<ObjectLiteral, ObjectLiteral>();
    const strip = (targets: ObjectLiteral[]) => {
        for (const { path, key } of removed) {
            for (const entity of collectPathRecords(targets, path)) {
                stripKey(entity, key, dropped);
            }
        }
    };

    const hydrate : KeyRelationHydrator = (input) : MaybeAsync<void> => {
        const records = new Set<ObjectLiteral>();

        for (const record of input) {
            if (isObject(record) && !hydrated.has(record)) {
                records.add(record);
            }
        }

        if (records.size === 0) {
            return undefined;
        }

        if (running) {
            return Promise.allSettled([running]).then(() => hydrate(input));
        }

        const targets = [...records];
        const steps = items.map((item, index) => () : MaybeAsync<void> => {
            const { load } = item;
            const entities = collectPathRecords(targets, item.path)
                .filter((entity) => !mounted[index]!.has(entity));
            const done = () => entities.forEach((entity) => mounted[index]!.add(entity));

            if (entities.length === 0) {
                return undefined;
            }

            const mount = (rows: ObjectLiteral[], loaded: Pick<KeyRelationLoaded, 'recordOf' | 'referenceOf'>) => {
                const output = item.resolver.mount(entities, {
                    load,
                    rows,
                    ...loaded,
                });

                if (isPromiseLike(output)) {
                    return Promise.resolve(output).then(done);
                }

                done();

                return undefined;
            };

            if (typeof load.fetch !== 'function') {
                const { rows, parents } = readRelationRows(entities, load.relation);

                return mount(rows, {
                    recordOf: (row) => parents.get(row),
                    referenceOf: () => undefined,
                });
            }

            // the reference columns are back on the records for the read.
            const references = new ReferenceIndex(load.reference, (record, key) => readLoadKey(record, key, dropped));
            const ids = references.collect(entities);
            const rows = ids.length > 0 ? load.fetch(ids) : [];
            const loaded = {
                recordOf: () => undefined,
                referenceOf: (record: ObjectLiteral) => references.of(record),
            };

            if (isPromiseLike(rows)) {
                return Promise.resolve(rows).then((value) => mount(value, loaded));
            }

            return mount(rows, loaded);
        });
        const settle = () => {
            for (const { path, key } of removed) {
                for (const entity of collectPathRecords(targets, path)) {
                    delete entity[key];
                }
            }

            targets.forEach((record) => hydrated.add(record));
        };

        // a retry reads what a failed call removed.
        for (const { path, key } of removed) {
            for (const entity of collectPathRecords(targets, path)) {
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
        const release = () => {
            if (running === work) {
                running = undefined;
            }
        };

        running = work;

        return work.then(release, (error: unknown) => {
            release();

            throw error;
        });
    };

    return hydrate;
}
