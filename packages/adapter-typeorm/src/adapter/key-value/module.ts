/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueLoad, KeyValueSelection } from '@rapiq/adapter-kit';
import { defineKeyValueSource } from '@rapiq/adapter-kit';
import type { IKeyResolver, ObjectLiteral } from '@rapiq/core';
import { AdapterError, collectConditionFields } from '@rapiq/core';
import type { FiltersBaseAdapter } from '@rapiq/adapter-sql';
import { BaseKeyTableResolver, escapeTableName, isKeyTableResolver } from '@rapiq/adapter-sql';
import type {
    DataSource,
    EntityMetadata,
    EntityTarget,
    SelectQueryBuilder,
} from 'typeorm';
import { FiltersAdapter } from '../filters';
import type { TypeormKeyContext, TypeormKeyLoad } from '../keys';
import { RelationsAdapter } from '../relations';
import { findKeyValueColumnName, findKeyValueEmbeddedProperties, isKeyValueRelationProperty } from './column';
import { findRelationPathMetadata } from '../metadata';
import { expandKeyValueOwner, resolveKeyValueOwner } from './owner';
import type { TypeormKeyTableResolverOptions } from './types';

/**
 * Entities carry the parent id under the bare parent key, so a parent
 * key inside an embedded (`profile.code`) is refused.
 */
function assertParentKey(parentKey: string | undefined) {
    if (parentKey && parentKey.includes('.')) {
        throw AdapterError.featureUnsupported('key-value:embedded-parent-key');
    }
}

function rootOf(queryBuilder: SelectQueryBuilder<any>) : EntityMetadata | undefined {
    const { mainAlias } = queryBuilder.expressionMap;

    return mainAlias && mainAlias.hasMetadata ? mainAlias.metadata : undefined;
}

/**
 * A readable name of an entity target, for an error message.
 */
function nameOfTarget(target: EntityTarget<any>) : string {
    if (typeof target === 'function') {
        return target.name;
    }

    if (typeof target === 'string') {
        return target;
    }

    const { options } = target as { options?: { name?: string } };

    return options?.name ?? 'an entity schema';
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

    readonly parent: EntityTarget<any> | undefined;

    readonly parentKey: string | undefined;

    /**
     * The owner and the entities inheriting from it, per metadata
     * collection of a data source: `initialize()` builds a new one, so
     * a re-initialized data source resolves its owners again.
     */
    protected owners: WeakMap<readonly EntityMetadata[], EntityMetadata[]>;

    constructor(options: TypeormKeyTableResolverOptions<ROW>) {
        super(defineKeyValueSource(options), options.foreignKey);

        this.target = options.target;
        this.parent = options.parent;
        this.parentKey = options.parentKey;
        this.owners = new WeakMap();
    }

    /**
     * The entity owning the rows on `connection`: `parent` when set,
     * else the target of the many-to-one relation of `target` joined on
     * `foreignKey`. A resolver resolving neither is a configuration
     * fault (`featureUnsupported('key-value:owner')`): without an owner
     * it would claim its keys on every root.
     */
    ownerOf(connection: DataSource) : EntityMetadata {
        return this.ownersOn(connection)[0] as EntityMetadata;
    }

    /**
     * The owner and every entity inheriting from it, resolved once per
     * metadata collection of the data source.
     *
     * @internal
     */
    protected ownersOn(connection: DataSource) : EntityMetadata[] {
        // typeorm replaces the collection with new metadata objects on
        // initialize(), and serves() compares entities by identity.
        let owners = this.owners.get(connection.entityMetadatas);

        if (!owners) {
            const owner = resolveKeyValueOwner(connection, this);

            if (!owner) {
                throw AdapterError.featureUnsupported(
                    'key-value:owner',
                    `The key table resolver of ${nameOfTarget(this.target)} has no owner: ` +
                    `${this.foreignKey} is the join column of no many-to-one relation, so declare its parent.`,
                );
            }

            owners = expandKeyValueOwner(connection, owner);
            this.owners.set(connection.entityMetadatas, owners);
        }

        return owners;
    }

    /**
     * Whether the rows hang off the entities `scope` reaches: the owner
     * or an entity inheriting from it. Without root metadata, the root
     * only.
     */
    serves(scope: string, context: TypeormKeyContext) : boolean {
        const root = rootOf(context.queryBuilder);

        if (!root) {
            return scope.length === 0;
        }

        const entity = findRelationPathMetadata(root, scope);

        return !!entity && this.ownersOn(context.queryBuilder.connection).includes(entity);
    }

    /**
     * Check the resolver against the builder's metadata when the adapter
     * is constructed: a `foreignKey` must be a column property of the
     * target, not a relation, and neither it nor `keyColumn` or
     * `valueColumn` may be an embedded path; the owner must resolve; a
     * resolver without `parentKey` correlates on its owner's single
     * primary column. Then the overlap with the other key table
     * resolvers and with the names the owner stores itself.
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

        assertParentKey(this.parentKey);

        const owner = this.ownerOf(connection);

        if (!this.parentKey) {
            if (owner.primaryColumns.length !== 1) {
                throw AdapterError.featureUnsupported('key-value:composite-key');
            }

            assertParentKey(owner.primaryColumns[0]!.propertyPath);
        }

        super.validate(resolvers, context);
    }

    /**
     * The owner and the entities inheriting from it.
     */
    protected ownersOf(context: TypeormKeyContext) : unknown[] {
        return this.ownersOn(context.queryBuilder.connection);
    }

    /**
     * The columns and relations of an owner. A relation to the target
     * holds the resolver's own rows: a prefix named like it reads those
     * very rows as a map, so that one name is left to the prefix.
     */
    protected override ownedNames(owner: unknown, context: TypeormKeyContext) : string[] {
        const metadata = owner as EntityMetadata;
        const { connection } = context.queryBuilder;
        const target = connection.hasMetadata(this.target) ? connection.getMetadata(this.target) : undefined;
        const { prefix } = this.source.mount;

        return [
            ...metadata.columns.map((column) => column.propertyPath),
            ...metadata.relations
                .filter((relation) => relation.propertyName !== prefix || relation.inverseEntityMetadata !== target)
                .map((relation) => relation.propertyName),
        ];
    }

    /**
     * `parentKey`, else the single primary column of the owner.
     */
    protected parentKeyOf(_scope: string, context: TypeormKeyContext) : string {
        if (this.parentKey) {
            assertParentKey(this.parentKey);

            return this.parentKey;
        }

        const owner = this.ownerOf(context.queryBuilder.connection);

        if (owner.primaryColumns.length !== 1) {
            throw AdapterError.featureUnsupported('key-value:composite-key');
        }

        const parentKey = owner.primaryColumns[0]!.propertyPath;

        assertParentKey(parentKey);

        return parentKey;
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
    protected override applyRowConditions(scope: FiltersBaseAdapter, alias: string, context: TypeormKeyContext) : void {
        const metadata = this.metadata(context);
        const { deleteDateColumn, discriminatorColumn } = metadata;
        const { escapeField } = context;

        if (deleteDateColumn && !context.queryBuilder.expressionMap.withDeleted) {
            scope.whereRaw(`${alias}.${escapeField(deleteDateColumn.databaseName)} IS NULL`);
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

        scope.whereRaw(
            `${alias}.${escapeField(discriminatorColumn.databaseName)} IN (${scope.buildParamsPlaceholders(values).join(', ')})`,
            ...values,
        );
    }

    /**
     * One query per selection over the target entity
     * (`foreignKey IN (ids)`), on the builder's connection and query
     * runner, so the loads join the caller's transaction. The query is
     * built right away, so a resolver `condition` the dialect cannot
     * express (`regex` on sqlite, say) is refused by `execute()` rather
     * than by `hydrate()`.
     */
    protected buildLoads(selections: KeyValueSelection[], context: TypeormKeyContext) : TypeormKeyTableLoad[] {
        // read at execute(), like the filters' soft-delete clause: a
        // later withDeleted() call must not make the loads disagree with
        // them.
        const { withDeleted } = context.queryBuilder.expressionMap;

        return selections.map((selection) => {
            const { queryBuilder, foreignKey } = this.buildRowQuery(context, selection, withDeleted);

            return {
                scope: selection.scope,
                reference: this.parentKeyOf(selection.scope, context),
                names: selection.names,
                selection,
                // an array parameter stays bound on every driver; sqlite
                // inlines a single numeric one.
                fetch: (referenceIds) => queryBuilder.clone()
                    .andWhere(`${foreignKey} IN (:...kv_ids)`, { kv_ids: referenceIds })
                    .getMany(),
            };
        });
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
        const scope = this.createScope(filters, alias, { ...filters.keyContext(), queryBuilder });

        this.whereRows(scope, selection);
        scope.execute();

        return { queryBuilder, foreignKey: scope.buildField(this.foreignKey) };
    }
}

/**
 * Whether `input` is a key table resolver of `@rapiq/adapter-typeorm`.
 *
 * @internal
 */
export function isTypeormKeyTableResolver(input: unknown) : input is TypeormKeyTableResolver {
    return isKeyTableResolver(input) &&
        typeof (input as Partial<TypeormKeyTableResolver>).ownerOf === 'function';
}

/**
 * Serve keys from the `(name, value)` rows of an entity: the flat names
 * `keys` (`locale`, a requested name without a row mounts `null`) or
 * every key below the wildcard `prefix` (`attributes` for
 * `'attributes.*'`, mounted as a map), on every entity of its owner a
 * query reaches: the root and each joined relation path whose entity is
 * the owner or inherits from it (`user.locale`). The owner is `parent`,
 * else the target of the many-to-one relation of `target` joined on
 * `foreignKey`; a resolver resolving neither is refused when the
 * adapter is constructed. A filter on a served key renders as a
 * correlated `exists` (`eq`, `ne`, `in`, `nin` and null checks), a
 * selected one is loaded by `hydrate()`.
 */
export function keyTableResolver<ROW extends ObjectLiteral = ObjectLiteral>(
    options: TypeormKeyTableResolverOptions<ROW>,
) : TypeormKeyTableResolver<ROW> {
    return new TypeormKeyTableResolver(options);
}
