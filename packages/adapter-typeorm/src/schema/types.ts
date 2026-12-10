/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    BaseSchemaOptions,
    FieldsOptions,
    FiltersOptions,
    GenericKeyResolver,
    KeyResolverMap,
    ObjectLiteral,
    PaginationOptions,
    RelationsOptions,
    SchemaOptions,
    SchemaRegistry,
    SortsOptions,
} from '@rapiq/core';
import type { EntityTarget } from 'typeorm';
import type { TypeormKeyResolver } from '../adapter';

/**
 * Marks an `allowed` list to be inherited from the entity's column
 * property paths (hidden `select: false` columns and virtual join
 * columns excluded).
 */
export type InheritSentinel = 'inherit';

type WithDerivableAllowed<OPTIONS extends { allowed?: unknown }> = Omit<OPTIONS, 'allowed'> & {
    allowed?: NonNullable<OPTIONS['allowed']> | InheritSentinel,
};

export type EntitySchemaOptions<
    RECORD extends ObjectLiteral = ObjectLiteral,
> = BaseSchemaOptions & {
    fields?: WithDerivableAllowed<FieldsOptions<RECORD>>,
    filters?: WithDerivableAllowed<FiltersOptions<RECORD>>,
    sorts?: WithDerivableAllowed<SortsOptions<RECORD>>,
    /**
     * @deprecated use {@link EntitySchemaOptions.sorts}. Removed in 3.0.
     */
    sort?: WithDerivableAllowed<SortsOptions<RECORD>>,
    relations?: RelationsOptions<RECORD>,
    pagination?: PaginationOptions,
    /**
     * The field types, keyed like the allow-lists. `'inherit'` derives
     * them from the entity's column types (hidden `select: false` and
     * virtual join columns excluded); a column no field type describes
     * (`bigint`, `decimal`, time-only and array columns) stays
     * untyped. An explicit map is used as given.
     */
    types?: SchemaOptions<RECORD>['types'] | InheritSentinel,
    /**
     * The generic key resolvers of the schema's records
     * (`defineComputedKey()`, `defineRemoteKey()`), passed through as declared.
     */
    keyResolvers?: GenericKeyResolver[],
};

export type EntitySchemasOptions =    Record<string, EntitySchemaOptions<any>> |
    Map<EntityTarget<any>, EntitySchemaOptions<any>>;

export type SchemaRegistryWithDataSourceOptions = {
    /**
     * Per-entity options, keyed by the derived schema name
     * (lower-camel entity name) or by the entity class itself.
     */
    schemas?: EntitySchemasOptions,

    /**
     * Registry to extend instead of creating a new one.
     * Schemas already registered under a derived name take
     * precedence — the entity is skipped.
     */
    registry?: SchemaRegistry,
};

export type AssertSchemaMatchesEntityOptions = {
    /**
     * The key resolvers of the adapter by schema name
     * (`defineKeyResolvers()`): the key table resolvers
     * (`keyTableResolver()`) registered under the schema's name are
     * considered. The names a considered resolver serves (its `keys`,
     * every key below its `prefix`, and the wildcard entry
     * `'<prefix>.*'`) are accepted as fields/filters keys and checked
     * against the schema and the entity; a problem of the resolver is
     * reported as `<TargetName>.<property>` (`<EntityName>.<reference>`
     * for the reference). A served name is a single segment: a `keys`
     * entry containing a dot is reported as `<TargetName>.mount:<name>`.
     * Other resolvers are not inspected.
     */
    keyResolvers?: KeyResolverMap<TypeormKeyResolver>,
};
