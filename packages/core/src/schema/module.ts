/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AggregatesSchema,
    FieldsSchema,
    FiltersSchema,
    GroupsSchema,
    PaginationSchema,
    RelationsSchema,
    SortsSchema,

    defineAggregatesSchema,
    defineFieldsSchema,
    defineFiltersSchema,
    defineGroupsSchema,
    definePaginationSchema,
    defineRelationsSchema,
    defineSortsSchema,
} from './parameter';
import type { SortsOptions } from './parameter';
import type {
    SchemaDescribeOptions,
    SchemaDescription,
    SchemaOptions,
} from './types';
import { Parameter } from '../constants';
import { SchemaError } from '../errors';
import type { GenericKeyResolver } from '../key-resolver';
import type { ObjectLiteral } from '../types';
import {
    assertKnownInputKeys,
    getWildcardPrefix,
    isPathDeclared,
    isWildcardKey,
    isWildcardPrefixOf,
    normalizeParameter,
    resolveAliasedKey,
} from '../utils';
import { BaseSchema } from './base';
import { assertFieldTypes, cloneFieldTypes } from './field-type/module';
import type { FieldType, FieldTypeNormalized } from './field-type';
import { assertWildcardEntries } from './wildcard';

const SCHEMA_INPUT_KEYS : string[] = [
    'name',
    'throwOnFailure',
    'strict',
    'schemaMapping',
    'indexes',
    'types',
    'keyResolvers',
    Parameter.FIELDS,
    Parameter.FILTERS,
    Parameter.PAGINATION,
    Parameter.RELATIONS,
    Parameter.SORTS,
    Parameter.SORT,
    Parameter.GROUPS,
    Parameter.AGGREGATES,
];

export class Schema<
    RECORD extends ObjectLiteral = ObjectLiteral,
    CONTEXT = any,
> extends BaseSchema<SchemaOptions<RECORD, CONTEXT>> {
    public readonly fields : FieldsSchema<RECORD, CONTEXT>;

    public readonly filters : FiltersSchema<RECORD, CONTEXT>;

    public readonly pagination : PaginationSchema;

    public readonly relations: RelationsSchema<RECORD, CONTEXT>;

    public readonly sorts: SortsSchema<RECORD, CONTEXT>;

    /**
     * @deprecated use {@link Schema.sorts}. The identical instance.
     * Removed in 3.0.
     */
    public readonly sort: SortsSchema<RECORD, CONTEXT>;

    public readonly groups : GroupsSchema<RECORD, CONTEXT>;

    public readonly aggregates : AggregatesSchema<RECORD, CONTEXT>;

    public readonly indexes : string[][];

    public readonly indexesIsUndefined : boolean;

    /**
     * The declared field types, keyed like the allow-lists; `undefined`
     * when undeclared.
     */
    public readonly types : Record<string, FieldTypeNormalized> | undefined;

    /**
     * The generic key resolvers declared for the schema's records.
     */
    public readonly keyResolvers : readonly GenericKeyResolver[];

    // ---------------------------------------------------------

    constructor(options: SchemaOptions<RECORD, CONTEXT> = {}) {
        super(options);

        assertKnownInputKeys(
            options,
            SCHEMA_INPUT_KEYS,
            (key, suggestion) => SchemaError.keyUnknown(key, suggestion),
        );

        if (options.fields instanceof FieldsSchema) {
            this.fields = options.fields.clone();
        } else {
            this.fields = defineFieldsSchema(options.fields);
        }

        if (options.filters instanceof FiltersSchema) {
            this.filters = options.filters.clone();
        } else {
            this.filters = defineFiltersSchema(options.filters);
        }

        if (options.pagination instanceof PaginationSchema) {
            this.pagination = options.pagination.clone();
        } else {
            this.pagination = definePaginationSchema(options.pagination);
        }

        if (options.relations instanceof RelationsSchema) {
            this.relations = options.relations.clone();
        } else {
            this.relations = defineRelationsSchema(options.relations);
        }

        const sortsInput = resolveAliasedKey(
            options,
            Parameter.SORTS,
            Parameter.SORT,
            (canonical, alias) => SchemaError.keyAmbiguous(canonical, alias),
        ) as SortsOptions<RECORD, CONTEXT> | SortsSchema<RECORD, CONTEXT> | undefined;

        if (sortsInput instanceof SortsSchema) {
            this.sorts = sortsInput.clone();
        } else {
            this.sorts = defineSortsSchema(sortsInput);
        }

        this.sort = this.sorts;

        if (options.groups instanceof GroupsSchema) {
            this.groups = options.groups.clone();
        } else {
            this.groups = defineGroupsSchema(options.groups);
        }

        if (options.aggregates instanceof AggregatesSchema) {
            this.aggregates = options.aggregates.clone();
        } else {
            this.aggregates = defineAggregatesSchema(options.aggregates);
        }

        if (typeof options.indexes === 'undefined') {
            this.indexes = [];
            this.indexesIsUndefined = true;
        } else {
            this.indexes = options.indexes.map((index) => [...index]);
            this.indexesIsUndefined = false;
        }

        if (typeof options.types !== 'undefined') {
            assertFieldTypes(options.types);

            this.types = cloneFieldTypes(options.types as Record<string, FieldType>);
        }

        this.keyResolvers = Object.freeze([...options.keyResolvers || []]);

        this.extendSchemasOptions();

        this.assertArrays();
        this.assertRequired();
        this.assertWildcards();
        this.assertIndexes();
        this.assertTypes();
    }

    // ---------------------------------------------------------

    /**
     * Reassigning the name restamps every sub-schema, which the
     * constructor otherwise does once. A sub-schema reaches back into
     * the registry by the name it carries, so a stale one would resolve
     * to the schema this one used to be.
     */
    override set name(input: string | undefined) {
        super.name = input;

        this.propagateName();
    }

    override get name() : string | undefined {
        return super.name;
    }

    private propagateName() {
        this.fields.name = this.options.name;
        this.filters.name = this.options.name;
        this.pagination.name = this.options.name;
        this.relations.name = this.options.name;
        this.sorts.name = this.options.name;
        this.groups.name = this.options.name;
        this.aggregates.name = this.options.name;
    }

    // ---------------------------------------------------------

    /**
     * Serialize the declared constraints of every (selected)
     * parameter into a JSON-safe {@link SchemaDescription}. The
     * relation target map is composed here, since the schema
     * mapping lives on this schema — an unmapped relation maps to
     * itself, mirroring registry resolution.
     */
    describe(options: SchemaDescribeOptions = {}) : SchemaDescription {
        const output : SchemaDescription = {
            name: this.options.name ?? null,
            strict: this.options.strict ?? false,
            indexes: this.indexesIsUndefined ?
                null :
                this.indexes.map((index) => [...index]),
            types: this.types ? cloneFieldTypes(this.types) : null,
        };

        const parameters : string[] = (options.parameters || Object.values(Parameter))
            .map((parameter) => normalizeParameter(parameter));

        if (parameters.includes(Parameter.FIELDS)) {
            output.fields = this.fields.describe();
        }

        if (parameters.includes(Parameter.FILTERS)) {
            output.filters = this.filters.describe();
        }

        if (parameters.includes(Parameter.PAGINATION)) {
            output.pagination = this.pagination.describe();
        }

        if (parameters.includes(Parameter.RELATIONS)) {
            output.relations = this.relations.describe();

            if (output.relations.allowed) {
                const schemas : Record<string, string> = {};

                for (const relation of output.relations.allowed) {
                    schemas[relation] = this.mapSchema(relation);
                }

                output.relations.schemas = schemas;
            }
        }

        if (parameters.includes(Parameter.SORTS)) {
            output.sorts = this.sorts.describe();
        }

        if (parameters.includes(Parameter.GROUPS)) {
            output.groups = this.groups.describe();
        }

        if (parameters.includes(Parameter.AGGREGATES)) {
            output.aggregates = this.aggregates.describe();
        }

        return output;
    }

    /**
     * Whether `name` is the prefix of a wildcard entry (`'<name>.*'`) of
     * the fields, filters or sorts allow-list: a namespace of keys of
     * this schema's records (`attributes` for `'attributes.*'`), never a
     * relation. A whole-prefix read is `fields=<name>`; an include of it
     * is refused.
     */
    isWildcardPrefix(name: string) : boolean {
        return this.getWildcardLists().some((list) => isWildcardPrefixOf(list, name));
    }

    // ---------------------------------------------------------

    /**
     * The allow-lists that may hold wildcard entries.
     */
    private getWildcardLists() : readonly string[][] {
        return [this.fields.allowed, this.filters.allowed, this.sorts.allowed];
    }

    /**
     * A filters `arrays` entry is a JSON array column, never a relation:
     * the resolver reads a listed name as a column, so one this schema
     * also declares a relation (`relations.allowed`/`default` or
     * `schemaMapping`) would escape its relation gating and the relations
     * hook while a backend still joins it. Refused at definition time.
     */
    private assertArrays() {
        const { arrays } = this.filters;

        if (!arrays) {
            return;
        }

        for (const name of arrays) {
            const declaration = this.findRelationDeclaration(name);

            if (declaration) {
                throw SchemaError.arrayColumnRelation(name, declaration);
            }
        }
    }

    /**
     * A `fields.required` entry is a column of the record: one this
     * schema also declares a relation would hydrate the relation whole on
     * every read, past its own fields policy, and a wildcard prefix
     * (`'attributes.*'` allowed) holds keys, not a column. Refused at
     * definition time.
     */
    private assertRequired() {
        for (const name of this.fields.required) {
            const declaration = this.findRelationDeclaration(name);

            if (declaration) {
                throw SchemaError.fieldRequiredInvalid(name, `it is declared a relation by ${declaration}`);
            }

            if (this.isWildcardPrefix(name)) {
                throw SchemaError.fieldRequiredInvalid(name, 'it is a wildcard prefix, whose keys are no columns');
            }
        }
    }

    /**
     * A wildcard prefix (`'attributes.*'`) holds keys, never related
     * records: one this schema also declares a relation would silently
     * switch from relation to wildcard semantics.
     * Refused at definition time. A sub-schema setter
     * (`fields.setAllowed()`) cannot see the relation declarations of
     * its siblings, so a wildcard set afterwards is not checked here;
     * an include of its prefix is refused all the same
     * ({@link isWildcardPrefix} reads the current lists).
     */
    /**
     * A wildcard index entry (`'attributes.*'`, the keys below a served
     * prefix) backs those keys alone: an index naming it holds no other
     * key, since no index spans the record and its side table.
     */
    private assertIndexes() {
        for (const index of this.indexes) {
            assertWildcardEntries(index);

            const wildcard = index.find((key) => isWildcardKey(key));

            if (typeof wildcard === 'undefined') {
                continue;
            }

            if (index.length > 1) {
                throw SchemaError.wildcardInvalid(
                    wildcard,
                    'an index naming a wildcard entry holds that entry alone: no index spans the record and the keys below its prefix',
                );
            }

            const declaration = this.findRelationDeclaration(getWildcardPrefix(wildcard) as string);

            if (declaration) {
                throw SchemaError.wildcardInvalid(wildcard, `the prefix is declared a relation by ${declaration}`);
            }
        }
    }

    /**
     * A filters `arrays` entry is a JSON array column: the only type
     * that describes it is `'json'`. Anything else would promise a
     * scalar the column does not hold.
     */
    private assertTypes() {
        if (!this.types || !this.filters.arrays) {
            return;
        }

        for (const name of this.filters.arrays) {
            const type = this.filters.typeOf(name);

            if (typeof type !== 'undefined' && type.type !== 'json') {
                throw SchemaError.fieldTypeInvalid(name, 'it is a filters array column, which only the type json describes');
            }
        }
    }

    private assertWildcards() {
        for (const list of this.getWildcardLists()) {
            for (const entry of list) {
                const prefix = getWildcardPrefix(entry);

                if (typeof prefix === 'undefined') {
                    continue;
                }

                const declaration = this.findRelationDeclaration(prefix);

                if (declaration) {
                    throw SchemaError.wildcardInvalid(entry, `the prefix is declared a relation by ${declaration}`);
                }
            }
        }
    }

    /**
     * Whether this schema declares `name` a relation of its records:
     * listed in `relations.default` or `relations.allowed`, or mapped by
     * `schemaMapping`.
     */
    hasRelationDeclaration(name: string) : boolean {
        return typeof this.findRelationDeclaration(name) !== 'undefined';
    }

    /**
     * The declaration naming `name` a relation of this schema, if any.
     */
    private findRelationDeclaration(name: string) : string | undefined {
        if (this.relations.default && isPathDeclared(name, this.relations.default)) {
            return 'relations.default';
        }

        if (this.relations.allowed && isPathDeclared(name, this.relations.allowed)) {
            return 'relations.allowed';
        }

        if (this.hasSchemaMapping(name)) {
            return 'schemaMapping';
        }

        return undefined;
    }

    private extendSchemasOptions() {
        this.extendSchemaOptions(this.fields);
        this.extendSchemaOptions(this.filters);
        this.extendSchemaOptions(this.pagination);
        this.extendSchemaOptions(this.relations);
        this.extendSchemaOptions(this.sorts);

        // name only: a groups or aggregates rejection is always fatal and a
        // bound schema permits nothing it does not declare, so the failure
        // policy and strict mode have nothing to steer there.
        if (typeof this.options.name !== 'undefined') {
            this.groups.name = this.options.name;
            this.aggregates.name = this.options.name;
        }

        // the types are the schema's own declaration: an adopted
        // filters sub-schema never keeps those of the schema it came
        // from, so an untyped schema clears them.
        this.filters.setTypes(this.types);

        if (this.indexesIsUndefined) {
            return;
        }

        this.filters.setIndexes(this.indexes);
        this.sorts.setIndexes(this.indexes);
    }

    private extendSchemaOptions(schema: BaseSchema<any>) {
        if (
            typeof this.options.throwOnFailure !== 'undefined' &&
            typeof schema.throwOnFailure === 'undefined'
        ) {
            schema.throwOnFailure = this.options.throwOnFailure;
        }

        if (
            typeof this.options.strict !== 'undefined' &&
            typeof schema.strict === 'undefined'
        ) {
            schema.strict = this.options.strict;
        }

        if (typeof this.options.name !== 'undefined') {
            schema.name = this.options.name;
        }
    }
}
