/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral, Schema } from '@rapiq/core';
import {
    ErrorCode,
    SchemaError,
    collectConditionFields,
    isFilter,
    isFilters,
} from '@rapiq/core';
import { DataSource, EntityMetadata } from 'typeorm';
import type { EntityTarget } from 'typeorm';
import type { TypeormKeyValueSource } from '../adapter';
import { findKeyValueEmbeddedProperties, isKeyValueRelationProperty } from '../adapter/key-value/column';
import { isKeyValueOwnerOf, resolveKeyValueOwner } from '../adapter/key-value/owner';
import { SchemaEntityIndexMismatchError, SchemaEntityMismatchError } from '../errors';
import type { AssertSchemaMatchesEntityOptions } from './types';

/**
 * Verify that every key referenced by the schema exists on the entity:
 * plain keys must be column property paths (embedded paths included),
 * dotted keys must be headed by a relation, and `relations.allowed`
 * and `relations.default` keys must be relation property names, and
 * `filters.arrays` entries must be columns, not relations. Turns
 * silent schema/entity drift (e.g. a renamed column) into a boot-time
 * failure instead of a dead allow-list entry or a runtime adapter error.
 *
 * Declared `indexes` are verified on top: every sequence must be a
 * leftmost prefix of the primary key, of a unique constraint or of
 * an index of the entity, so an index policy cannot outlive the
 * index it promises.
 *
 * Pass `keyValueSources` to accept the names those tables serve and to
 * verify the tables themselves (see {@link AssertSchemaMatchesEntityOptions}).
 * Only the tables the entity owns (see `TypeormKeyValueSource.parent`),
 * those owned by an entity it inherits from, and those without a resolvable owner are considered, so one global
 * list serves every schema.
 * A key-value relation (`relations.keyValue`) must be served by a nested
 * mount of one of them, reported as `<schema>.relations.keyValue:<name>`
 * otherwise; a nested mount serving a relation the schema does not
 * declare as key-value is reported as `<Target>.mount:<relation>`. A served
 * key-value relation need not exist as an entity relation.
 *
 * @throws SchemaEntityMismatchError carrying every offending key.
 * @throws SchemaEntityIndexMismatchError carrying every unbacked
 *         index sequence.
 */
export function assertSchemaMatchesEntity<
    RECORD extends ObjectLiteral = ObjectLiteral,
>(
    schema: Schema<RECORD>,
    metadata: EntityMetadata,
    options?: AssertSchemaMatchesEntityOptions,
) : void;
export function assertSchemaMatchesEntity<
    RECORD extends ObjectLiteral = ObjectLiteral,
>(
    schema: Schema<RECORD>,
    target: EntityTarget<RECORD>,
    dataSource: DataSource,
    options?: AssertSchemaMatchesEntityOptions,
) : void;
export function assertSchemaMatchesEntity<
    RECORD extends ObjectLiteral = ObjectLiteral,
>(
    schema: Schema<RECORD>,
    target: EntityMetadata | EntityTarget<RECORD>,
    dataSourceOrOptions?: DataSource | AssertSchemaMatchesEntityOptions,
    maybeOptions?: AssertSchemaMatchesEntityOptions,
) : void {
    let metadata : EntityMetadata;
    let options : AssertSchemaMatchesEntityOptions | undefined;
    let dataSource : DataSource | undefined;

    if (dataSourceOrOptions instanceof DataSource) {
        dataSource = dataSourceOrOptions;
        options = maybeOptions;
    } else {
        options = dataSourceOrOptions;
    }

    if (target instanceof EntityMetadata) {
        metadata = target;
    } else {
        if (!(dataSource instanceof DataSource)) {
            throw new SchemaError({
                message: 'A data source is required to resolve the metadata of an entity target.',
                code: ErrorCode.INPUT_INVALID,
            });
        }

        metadata = dataSource.getMetadata(target);
    }

    const columns = new Set<string>(metadata.columns.map(
        (column) => column.propertyPath,
    ));
    const relations = new Set<string>(metadata.relations.map(
        (relation) => relation.propertyName,
    ));

    const invalid = new Set<string>();

    // a table owned by another entity serves that entity (and the
    // entities inheriting from it), not this one; a table without a
    // resolvable owner serves any root.
    const tables : TypeormKeyValueSource<any>[] = (options?.keyValueSources || []).filter((table) => {
        const owner = resolveKeyValueOwner(dataSource || metadata.connection, table);

        return typeof owner === 'undefined' || isKeyValueOwnerOf(metadata, owner);
    });
    // a nested mount serves its relation as a whole (`<relation>.<key>`
    // keys); every other mount serves undotted root names only.
    const isServedRelation = (name: string) => tables.some(
        (table) => !!table.mount && table.mount.relation === name,
    );
    const isServed = (key: string) => tables.some(
        (table) => !!table.mount &&
            (typeof table.mount.relation !== 'undefined' || !key.includes('.')) &&
            table.mount.resolve(key) !== undefined,
    );

    const headOf = (key: string) => {
        const index = key.indexOf('.');

        return index === -1 ? key : key.substring(0, index);
    };

    const checkColumnKey = (key: unknown) => {
        if (typeof key !== 'string' || columns.has(key) || isServed(key)) {
            return;
        }

        // dotted keys not matching a column path (embedded)
        // must be headed by a relation — the remainder belongs
        // to the related entity's own schema.
        const head = headOf(key);

        if (head !== key && relations.has(head)) {
            return;
        }

        invalid.add(key);
    };
    const checkColumnKeys = (keys: string[] | string[][]) => {
        for (const key of keys.flat()) {
            checkColumnKey(key);
        }
    };
    // a filters default is a condition tree, not a key list — walk it
    // and validate every leaf field like a filters allow-list entry.
    const checkCondition = (condition: ICondition) => {
        if (isFilters(condition)) {
            for (const child of condition.value) {
                checkCondition(child);
            }

            return;
        }

        if (isFilter(condition)) {
            checkColumnKey(condition.field);
        }
    };

    checkColumnKeys(schema.fields.default);
    checkColumnKeys(schema.fields.allowed);

    checkColumnKeys(schema.filters.allowed);

    if (schema.filters.default) {
        checkCondition(schema.filters.default);
    }

    // an arrays entry is read as a JSON array column, never a relation:
    // a relation listed there would escape its relation gating while
    // the backend still joins it, and a name that is no column at all
    // backs no array.
    for (const name of schema.filters.arrays || []) {
        if (relations.has(name) || !columns.has(name)) {
            invalid.add(`${schema.name}.filters.arrays:${name}`);
        }
    }

    // a served name, root or `<relation>.<key>`, backs neither a sort
    // (the adapter refuses it) nor an index (a text value cannot):
    // both are plain column checks. An undotted key is decided by its
    // head alone, so `isServed` only answers for a dotted (nested) key.
    const checkPlainKeys = (keys: string[] | string[][]) => {
        for (const key of keys.flat()) {
            if (
                typeof key === 'string' &&
                !columns.has(key) &&
                (headOf(key) === key || isServed(key))
            ) {
                invalid.add(key);
            } else {
                checkColumnKey(key);
            }
        }
    };

    checkPlainKeys(schema.sorts.allowed);
    checkPlainKeys(schema.sorts.defaultKeys);

    // an index key is a column of the entity's own table: a drifted
    // one is reported as such rather than as an unbacked sequence.
    checkPlainKeys(schema.indexes);

    // relation keys resolve against relations only (the allow-list
    // getter folds in every `relations.default` entry): the first
    // (or sole) segment must be a relation property name.
    for (const key of schema.relations.allowed || []) {
        const head = headOf(key);

        // a served relation has no relation below it.
        if (
            (!relations.has(head) && !isServedRelation(key)) ||
            (head !== key && isServedRelation(head))
        ) {
            invalid.add(key);
        }
    }

    // a key-value relation is read from the table of a nested mount: one
    // without such a mount would be joined and return raw rows.
    const keyValue : string[] = schema.relations.keyValue || [];

    for (const name of keyValue) {
        if (!isServedRelation(name)) {
            invalid.add(`${schema.name}.relations.keyValue:${name}`);
        }
    }

    if (tables.length > 0) {
        const connection = dataSource || metadata.connection;
        const primary = metadata.primaryColumns.map((column) => column.propertyPath);

        for (const table of tables) {
            const target = connection.getMetadata(table.target);

            if (!table.mount) {
                invalid.add(`${target.name}.mount`);
            } else {
                // a nested mount serves a relation the schema must
                // declare keyValue: its keys resolve only through it.
                const { relation } = table.mount;

                if (typeof relation !== 'undefined' && !keyValue.includes(relation)) {
                    invalid.add(`${target.name}.mount:${relation}`);
                }

                // the map is assigned to the entity under the relation's
                // name: it must not replace a column (`id`) or an
                // embedded one (`profile`).
                if (typeof relation !== 'undefined') {
                    const shadowsColumn = [...columns].some(
                        (column) => column === relation || column.startsWith(`${relation}.`),
                    );

                    if (shadowsColumn) {
                        invalid.add(`${target.name}.mount:${relation}`);
                    }
                }

                // names served by a closed mount must be reachable
                // through an allow-list (unless that list is unset), and
                // never shadow a column or relation of the entity.
                for (const name of table.mount.names || []) {
                    // a dot means a relation path: never a served root key.
                    if (name.includes('.')) {
                        invalid.add(`${target.name}.mount:${name}`);

                        continue;
                    }

                    if (
                        !schema.fields.allowedIsUndefined &&
                        !schema.filters.allowedIsUndefined &&
                        !schema.fields.allowed.includes(name) &&
                        !schema.filters.allowed.includes(name)
                    ) {
                        invalid.add(name);
                    }
                }

                for (const key of [...columns, ...relations]) {
                    if (table.mount.resolve(key) !== undefined) {
                        invalid.add(key);
                    }
                }
            }

            const properties = [
                table.foreignKey,
                table.keyColumn || 'name',
                table.valueColumn || 'value',
                ...collectConditionFields(table.condition),
            ];

            for (const property of properties) {
                if (!target.findColumnWithPropertyPath(property)) {
                    invalid.add(`${target.name}.${property}`);
                }
            }

            // the loads read these off each row by name: an embedded
            // path is no own property of the row.
            for (const property of findKeyValueEmbeddedProperties(table)) {
                invalid.add(`${target.name}.${property}`);
            }

            // the loads read the foreign key and the stored name off
            // each row by their property, which a relation leaves unset.
            for (const property of [table.foreignKey, table.keyColumn || 'name']) {
                if (isKeyValueRelationProperty(target, property)) {
                    invalid.add(`${target.name}.${property}`);
                }
            }

            if (table.parentKey) {
                // the adapter refuses a parent key inside an embedded.
                if (table.parentKey.includes('.')) {
                    invalid.add(`${metadata.name}.parentKey`);
                } else if (!columns.has(table.parentKey)) {
                    invalid.add(`${metadata.name}.${table.parentKey}`);
                }
            } else if (primary.length !== 1 || primary[0]!.includes('.')) {
                // the adapter infers the single primary column, and
                // refuses it inside an embedded like an explicit key.
                invalid.add(`${metadata.name}.parentKey`);
            }
        }
    }

    if (invalid.size > 0) {
        throw new SchemaEntityMismatchError({
            schema: schema.name,
            entity: metadata.name,
            keys: [...invalid],
        });
    }

    // every declared index sequence must be a leftmost prefix of a
    // real one: the primary key, a unique constraint or an index.
    // Both lists are consulted, since a `@Unique` lands in `indices`
    // on the mysql family and a unique `@Index` in `uniques` on
    // cockroachdb.
    const sequences : string[][] = [
        metadata.primaryColumns.map((column) => column.propertyPath),
        ...metadata.uniques.map((unique) => unique.columns.map(
            (column) => column.propertyPath,
        )),
        ...metadata.indices.map((index) => index.columns.map(
            (column) => column.propertyPath,
        )),
    ];

    // a declared prefix is served by any longer real index, never the
    // other way round.
    const isServedBy = (
        index: string[],
        sequence: string[],
    ) : boolean => index.length <= sequence.length &&
        index.every((key, position) => sequence[position] === key);

    const indexes = schema.indexes.filter(
        (index) => sequences.every((sequence) => !isServedBy(index, sequence)),
    );

    if (indexes.length > 0) {
        throw new SchemaEntityIndexMismatchError({
            schema: schema.name,
            entity: metadata.name,
            indexes,
        });
    }
}
