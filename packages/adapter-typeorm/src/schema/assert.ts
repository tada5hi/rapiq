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
    isWildcardKey,
} from '@rapiq/core';
import { DataSource, EntityMetadata } from 'typeorm';
import type { EntityTarget } from 'typeorm';
import { isTypeormKeyTableResolver } from '../adapter';
import { findKeyValueEmbeddedProperties, isKeyValueRelationProperty } from '../adapter/key-value/column';
import { isKeyValueOwnerOf } from '../adapter/key-value/owner';
import { isMapColumn } from '../adapter/metadata';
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
 * Pass `keyResolvers` to accept the names the key table resolvers among
 * them serve and to verify those resolvers (see
 * {@link AssertSchemaMatchesEntityOptions}). A wildcard entry
 * (`'attributes.*'`) must name a map column of the entity (`json`,
 * `jsonb`, `simple-json` or `hstore`) or the prefix of one of them. A key-value relation (`relations.keyValue`)
 * must be served by a prefix resolver, reported as
 * `<schema>.relations.keyValue:<name>` otherwise; a prefix the schema
 * neither declares as key-value nor admits by a wildcard entry is
 * reported as `<Target>.mount:<prefix>`. A served prefix need not exist
 * as an entity column or relation.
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

    // a resolver owned by another entity serves that entity (and the
    // entities inheriting from it), not this one. One without a
    // resolvable owner is a configuration fault, thrown here as by the
    // adapter (`key-value:owner`).
    const connection = dataSource || metadata.connection;
    const tables = (options?.keyResolvers || [])
        .filter(isTypeormKeyTableResolver)
        .filter((table) => isKeyValueOwnerOf(metadata, table.ownerOf(connection)));
    // a prefix resolver serves its prefix as a whole (`<prefix>.<key>`
    // keys); every other one serves undotted root names only.
    const isServedRelation = (name: string) => tables.some(
        (table) => table.source.mount.prefix === name,
    );
    const isServed = (key: string) => tables.some(
        (table) => (typeof table.source.mount.prefix !== 'undefined' || !key.includes('.')) &&
            table.source.mount.resolve(key) !== undefined,
    );
    // a wildcard entry admits the keys of a map column (JSON or hstore)
    // or of a served prefix; any other column holds no keys.
    const isServedWildcard = (key: string) => {
        const prefix = key.substring(0, key.length - 2);
        const column = metadata.columns.find((item) => item.propertyPath === prefix);

        return (!!column && isMapColumn(column)) || isServedRelation(prefix);
    };

    const headOf = (key: string) => {
        const index = key.indexOf('.');

        return index === -1 ? key : key.substring(0, index);
    };

    const checkColumnKey = (key: unknown) => {
        if (typeof key !== 'string' || columns.has(key) || isServed(key)) {
            return;
        }

        if (isWildcardKey(key)) {
            if (!isServedWildcard(key)) {
                invalid.add(key);
            }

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
        const primary = metadata.primaryColumns.map((column) => column.propertyPath);
        const wildcard = (prefix: string) => `${prefix}.*`;

        for (const table of tables) {
            const target = connection.getMetadata(table.target);
            const { mount } = table.source;

            // a prefix the schema must declare: as a key-value
            // relation, or by a wildcard entry.
            const { prefix } = mount;

            if (
                typeof prefix !== 'undefined' &&
                !keyValue.includes(prefix) &&
                !schema.fields.allowed.includes(wildcard(prefix)) &&
                !schema.filters.allowed.includes(wildcard(prefix))
            ) {
                invalid.add(`${target.name}.mount:${prefix}`);
            }

            // the map is assigned to the entity under the prefix: it
            // must not replace a column (`id`) or an embedded one
            // (`profile`).
            if (typeof prefix !== 'undefined') {
                const shadowsColumn = [...columns].some(
                    (column) => column === prefix || column.startsWith(`${prefix}.`),
                );

                if (shadowsColumn) {
                    invalid.add(`${target.name}.mount:${prefix}`);
                }
            }

            // names served by a closed mount must be reachable
            // through an allow-list (unless that list is unset), and
            // never shadow a column or relation of the entity.
            for (const name of mount.names || []) {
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
                if (mount.resolve(key) !== undefined) {
                    invalid.add(key);
                }
            }

            const properties = [
                table.foreignKey,
                table.source.keyColumn,
                table.source.valueColumn,
                ...collectConditionFields(table.source.condition),
            ];

            for (const property of properties) {
                if (!target.findColumnWithPropertyPath(property)) {
                    invalid.add(`${target.name}.${property}`);
                }
            }

            // the loads read these off each row by name: an embedded
            // path is no own property of the row.
            for (const property of findKeyValueEmbeddedProperties({
                foreignKey: table.foreignKey,
                keyColumn: table.source.keyColumn,
                valueColumn: table.source.valueColumn,
            })) {
                invalid.add(`${target.name}.${property}`);
            }

            // the loads read the foreign key and the stored name off
            // each row by their property, which a relation leaves unset.
            for (const property of [table.foreignKey, table.source.keyColumn]) {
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
