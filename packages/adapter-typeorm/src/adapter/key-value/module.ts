/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueLoad } from '@rapiq/adapter-kit';
import { defineKeyValueSource } from '@rapiq/adapter-kit';
import type { IKeyResolver, KeyValueSelection, ObjectLiteral } from '@rapiq/core';
import { AdapterError, collectConditionFields } from '@rapiq/core';
import type { FiltersBaseAdapter } from '@rapiq/adapter-sql';
import { BaseKeyTableResolver, escapeTableName, isKeyTableResolver } from '@rapiq/adapter-sql';
import type { EntityMetadata, EntityTarget, SelectQueryBuilder } from 'typeorm';
import { FiltersAdapter } from '../filters';
import type { TypeormKeyContext, TypeormKeyLoad } from '../keys';
import { RelationsAdapter } from '../relations';
import { findKeyValueColumnName, findKeyValueEmbeddedProperties, isKeyValueRelationProperty } from './column';
import { findRelationPathMetadata } from '../metadata';
import type { TypeormKeyTableResolverOptions } from './types';

/**
 * Entities carry the reference under its bare property, so a reference
 * inside an embedded (`profile.code`) is refused.
 */
function assertReference(reference: string | undefined) {
    if (reference && reference.includes('.')) {
        throw AdapterError.featureUnsupported('key-value:embedded-reference');
    }
}

function rootOf(queryBuilder: SelectQueryBuilder<any>) : EntityMetadata | undefined {
    const { mainAlias } = queryBuilder.expressionMap;

    return mainAlias && mainAlias.hasMetadata ? mainAlias.metadata : undefined;
}

/**
 * A load of a key table resolver of `@rapiq/adapter-typeorm`.
 */
type TypeormKeyTableLoad = TypeormKeyLoad & KeyValueLoad;

/**
 * A key resolver of `@rapiq/adapter-typeorm` over the `(name, value)`
 * rows of an entity (see {@link keyTableResolver}).
 */
export class TypeormKeyTableResolver<
    ROW extends ObjectLiteral = ObjectLiteral,
> extends BaseKeyTableResolver<TypeormKeyContext, TypeormKeyTableLoad, ROW> {
    readonly target: EntityTarget<ROW>;

    readonly reference: string | undefined;

    constructor(options: TypeormKeyTableResolverOptions<ROW>) {
        super(defineKeyValueSource(options), options.foreignKey);

        this.target = options.target;
        this.reference = options.reference;
    }

    /**
     * Check the resolver against the builder's metadata when the adapter
     * is constructed: a `foreignKey` must be a column property of the
     * target, not a relation, and neither it nor `keyColumn`,
     * `valueColumn` or `reference` may be an embedded path. Then the
     * overlap with the other key table resolvers of its schema.
     */
    override validate(resolvers: readonly IKeyResolver<TypeormKeyContext, any, any, any>[], context: TypeormKeyContext) : void {
        const { connection } = context.queryBuilder;
        const columns = {
            foreignKey: this.foreignKey,
            keyColumn: this.source.keyColumn,
            valueColumn: this.source.valueColumn,
        };

        if (findKeyValueEmbeddedProperties(columns).length > 0) {
            throw AdapterError.featureUnsupported('key-value:embedded-column');
        }

        if (connection.hasMetadata(this.target)) {
            const target = connection.getMetadata(this.target);

            if (isKeyValueRelationProperty(target, this.foreignKey)) {
                throw AdapterError.featureUnsupported('key-value:relation-foreign-key');
            }

            // the loads read the stored name off each row by its
            // property, which a relation leaves unset.
            if (isKeyValueRelationProperty(target, this.source.keyColumn)) {
                throw AdapterError.featureUnsupported('key-value:relation-key-column');
            }
        }

        assertReference(this.reference);

        super.validate(resolvers);
    }

    /**
     * `reference`, else the single primary column of the entity at the
     * context's path, once the rows are known to hang off that entity
     * (`assertRecords()`). Without metadata of that entity, `reference`
     * is required (`featureUnsupported('key-value:reference')`).
     */
    protected referenceOf(context: TypeormKeyContext) : string {
        const root = rootOf(context.queryBuilder);
        const entity = root ? findRelationPathMetadata(root, context.path) : undefined;

        if (entity) {
            this.assertRecords(entity, context);
        }

        if (this.reference) {
            return this.reference;
        }

        if (!entity) {
            throw AdapterError.featureUnsupported(
                'key-value:reference',
                'A key table resolver serving records without entity metadata needs a reference.',
            );
        }

        if (entity.primaryColumns.length !== 1) {
            throw AdapterError.featureUnsupported('key-value:composite-key');
        }

        const reference = entity.primaryColumns[0]!.propertyPath;

        assertReference(reference);

        return reference;
    }

    /**
     * Refuse serving the entities `entity` when the rows hang off another
     * entity: a target whose many-to-one relation joins on `foreignKey`
     * names the entity of its rows, which `entity` must be or inherit
     * from (single-table inheritance). A resolver registered under the
     * schema of another entity is a server configuration fault
     * (`featureUnsupported('key-value:schema')`).
     *
     * @internal
     */
    protected assertRecords(entity: EntityMetadata, context: TypeormKeyContext) : void {
        const { connection } = context.queryBuilder;

        if (!connection.hasMetadata(this.target)) {
            return;
        }

        const target = connection.getMetadata(this.target);
        const relation = target.manyToOneRelations.find((item) => item.joinColumns.some((column) => !!column.referencedColumn && (
            column.propertyName === this.foreignKey ||
            column.databaseName === this.foreignKey
        )));

        if (!relation) {
            return;
        }

        const parent = relation.inverseEntityMetadata;

        for (let current : EntityMetadata | undefined = entity; current; current = current.parentEntityMetadata) {
            if (current === parent) {
                return;
            }
        }

        throw AdapterError.featureUnsupported(
            'key-value:schema',
            `The key table resolver of ${target.name} serves ${entity.name} records, but its rows hang off ` +
            `${parent.name}: register it under the schema of ${parent.name}.`,
        );
    }

    protected metadata(context: TypeormKeyContext) : EntityMetadata {
        return context.queryBuilder.connection.getMetadata(this.target);
    }

    /**
     * The table path (schema included) as the driver escapes it.
     */
    protected tableName(context: TypeormKeyContext) : string {
        return escapeTableName(this.metadata(context).tablePath, context.escapeField);
    }

    /**
     * A column is named by its property on the target (`userId` ->
     * `user_id`).
     */
    protected override column(name: string, context: TypeormKeyContext) : string {
        return findKeyValueColumnName(this.metadata(context), name);
    }

    protected override tableTarget(context: TypeormKeyContext) : unknown {
        return this.metadata(context);
    }

    /**
     * A soft-deleted row counts as absent, as it does for `hydrate`,
     * unless the builder reads `withDeleted`. A target that is a
     * single-table-inheritance child only sees rows of its own
     * discriminator values (its own and its children's), the restriction
     * typeorm adds to the `hydrate` query of that entity.
     */
    protected override applyRowConditions(rows: FiltersBaseAdapter, alias: string, context: TypeormKeyContext) : void {
        const metadata = this.metadata(context);
        const { deleteDateColumn, discriminatorColumn } = metadata;
        const { escapeField } = context;

        if (deleteDateColumn && !context.queryBuilder.expressionMap.withDeleted) {
            rows.whereRaw(`${alias}.${escapeField(deleteDateColumn.databaseName)} IS NULL`);
        }

        if (!discriminatorColumn || !metadata.parentEntityMetadata) {
            return;
        }

        const values = [
            ...metadata.childEntityMetadatas
                .filter((child) => child.discriminatorColumn)
                .map((child) => child.discriminatorValue),
            metadata.discriminatorValue,
        ];

        rows.whereRaw(
            `${alias}.${escapeField(discriminatorColumn.databaseName)} IN (${rows.buildParamsPlaceholders(values).join(', ')})`,
            ...values,
        );
    }

    /**
     * One query over the target entity
     * (`foreignKey IN (ids)`), on the builder's connection and query
     * runner, so the loads join the caller's transaction. The query is
     * built right away, so a resolver `condition` the dialect cannot
     * express (`regex` on sqlite, say) is refused by `execute()` rather
     * than by `hydrate()`.
     */
    protected buildLoad(selection: KeyValueSelection, context: TypeormKeyContext) : TypeormKeyTableLoad {
        // read at execute(), like the filters' soft-delete clause: a
        // later withDeleted() call must not make the loads disagree with
        // them.
        const { withDeleted } = context.queryBuilder.expressionMap;
        const reference = this.referenceOf(context);
        const { queryBuilder, foreignKey } = this.buildRowQuery(context, selection, withDeleted);

        return {
            reference,
            names: selection.names,
            selection,
            // an array parameter stays bound on every driver; sqlite
            // inlines a single numeric one.
            fetch: (referenceIds) => queryBuilder.clone()
                .andWhere(`${foreignKey} IN (:...kv_ids)`, { kv_ids: referenceIds })
                .getMany(),
        };
    }

    /**
     * The query reading the rows of a selection, without the parent
     * restriction, and the rendered foreign key column. The rows carry
     * the target's selected columns plus `foreignKey`, `keyColumn`,
     * `valueColumn` and the `condition` fields, even when one is
     * declared `select: false`.
     *
     * @internal
     */
    protected buildRowQuery(
        context: TypeormKeyContext,
        selection: KeyValueSelection,
        withDeleted: boolean,
    ) : { queryBuilder: SelectQueryBuilder<any>, foreignKey: string } {
        const root = context.queryBuilder;
        const metadata = root.connection.getMetadata(this.target);
        const alias = 'kv';

        // getMany() applies the target's single-table-inheritance
        // discriminator itself.
        const queryBuilder = root.createQueryBuilder()
            .select(alias)
            .from(metadata.target, alias);

        // the alias selection skips `select: false` columns; the columns
        // the loads correlate, name and decode by are selected explicitly
        // (only the hidden ones: the alias already renders the others).
        const required = new Set([
            this.foreignKey,
            this.source.keyColumn,
            this.source.valueColumn,
            ...collectConditionFields(this.source.condition),
        ]);

        for (const property of required) {
            const found = metadata.findColumnWithPropertyPath(property);

            if (found && !found.isSelect) {
                queryBuilder.addSelect(`${alias}.${property}`);
            }
        }

        // a soft-deleted row counts as absent, as it does for the
        // filters, unless the bound builder read deleted rows at
        // execute().
        if (withDeleted) {
            queryBuilder.withDeleted();
        }

        // fields are properties of the target, rendered as its columns.
        const filters = new FiltersAdapter(queryBuilder, new RelationsAdapter(queryBuilder));
        const rows = this.createRowFilters(filters, alias, { ...filters.keyContext(), queryBuilder });

        this.whereRows(rows, selection);
        rows.execute();

        return { queryBuilder, foreignKey: rows.buildField(this.foreignKey) };
    }
}

/**
 * Whether `input` is a key table resolver of `@rapiq/adapter-typeorm`.
 *
 * @internal
 */
export function isTypeormKeyTableResolver(input: unknown) : input is TypeormKeyTableResolver {
    return isKeyTableResolver(input) &&
        typeof (input as Partial<TypeormKeyTableResolver>).target !== 'undefined';
}

/**
 * Serve keys from the `(name, value)` rows of an entity: the flat names
 * `keys` (`locale`, a requested name without a row mounts `null`) or
 * every key below the wildcard `prefix` (`attributes` for
 * `'attributes.*'`, mounted as a map), on every entity of the schema it
 * is registered under (`defineKeyResolvers()`) a query reaches: the
 * root of a query on it and each relation path reaching it
 * (`user.locale`). `foreignKey` holds the `reference` of the entity a
 * row hangs off, by default its single primary column. An entity
 * inheriting from another (single-table inheritance) has a schema of
 * its own: register the resolver under each schema whose records it
 * serves (`{ person: [settings], lead: [settings] }`). A filter on a
 * served key renders as a correlated `exists` (`eq`, `ne`, `in`, `nin`
 * and null checks), a selected one is loaded by `hydrate()`.
 */
export function keyTableResolver<ROW extends ObjectLiteral = ObjectLiteral>(
    options: TypeormKeyTableResolverOptions<ROW>,
) : TypeormKeyTableResolver<ROW> {
    return new TypeormKeyTableResolver(options);
}
