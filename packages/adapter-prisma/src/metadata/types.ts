export type DatamodelField = {
    name: string,

    /**
     * `'object'` marks a relation field; scalars and enums address
     * columns.
     */
    kind: string,

    /**
     * Relation fields: to-many. Scalars: a scalar list.
     */
    isList: boolean,

    /**
     * Inverse of nullability: a required field can never hold null.
     */
    isRequired: boolean,

    /**
     * Scalar type name (`'String'`, `'Int'`, …) or, for relation
     * fields, the related model name.
     */
    type: string,

    /**
     * The field is the model's `@id`.
     */
    isId?: boolean,

    /**
     * The native database type (`@db.Uuid` as `['Uuid', []]`), when
     * the datamodel carries it.
     */
    nativeType?: readonly [string, readonly string[]] | null,
};

export type DatamodelModel = {
    name: string,
    fields: DatamodelField[],

    /**
     * The fields of a compound `@@id`.
     */
    primaryKey?: { fields: string[] } | null,
};

export type DatamodelEnum = {
    name: string,
    values: readonly { name: string }[],
};

export type Datamodel = {
    models: DatamodelModel[],

    /**
     * The enums the enum fields (`kind: 'enum'`) name by their `type`.
     */
    enums?: DatamodelEnum[],
};

/**
 * What the adapter needs to know about the targeted model. Every
 * question may answer `undefined` for "unknown": the adapter then
 * falls back to its documented default instead of guessing silently.
 */
export interface IMetadata {
    /**
     * Whether the addressed path is a relation rather than a column.
     * A relation accepts only `is`/`isNot`/`some`/`every`/`none`, so a
     * null check on one must be expressed as presence, not as a null
     * comparison.
     */
    isRelation(path: string): boolean | undefined;

    /**
     * Whether the relation addressed by a dotted path is to-many
     * (`some`/`none`) rather than to-one (`is`).
     */
    isToMany(path: string): boolean | undefined;

    /**
     * Whether the field addressed by a dotted path holds strings and
     * may therefore participate in case-insensitive comparison. The
     * capability veto on the fold policy: the direct analogue of the
     * `@rapiq/adapter-typeorm` column-type check.
     */
    isString(path: string): boolean | undefined;

    /**
     * Whether the field addressed by a dotted path holds a date, so a
     * value that crossed the untyped wire as a string has to be read
     * back as the instant it denotes before prisma sees it.
     *
     * Optional: an implementation that does not answer leaves date
     * operands untouched, which is what this adapter did before the
     * question existed.
     */
    isDate?(path: string): boolean | undefined;

    /**
     * Whether the field addressed by a dotted path is a `Json` field
     * declared with the native type `@db.Json`: postgres' `json`, which
     * has no ordering operator (unlike the default `jsonb`), so on a
     * provider whose `jsonNativeOrdering` is `false` an ordering filter
     * on it is refused before it reaches the database
     * (`filters:comparison`, a 400). Mysql's native JSON orders.
     *
     * Optional: an implementation that does not answer leaves every
     * ordering to the database.
     */
    isNativeJson?(path: string): boolean | undefined;

    /**
     * Whether the field addressed by a dotted path is a `Json` field,
     * whose filter has no `in`/`notIn` and reads a database null only
     * as `Prisma.DbNull`, which this package cannot import: membership
     * renders as an `OR` of `equals`, and a filter that has to test for
     * a database null is refused (`filters:comparison`, a 400).
     *
     * Optional: an implementation that does not answer renders every
     * field as a scalar one.
     */
    isJson?(path: string): boolean | undefined;

    /**
     * Whether the field addressed by a dotted path can hold null.
     *
     * Load-bearing: the null-inclusive complement of a negated
     * operator adds a `{ field: null }` arm, and prisma rejects that
     * arm on a required column with a validation error. Known-required
     * fields drop the arm: semantically identical, since no null can
     * exist there.
     */
    isNullable(path: string): boolean | undefined;

    /**
     * The model a relation path reaches, or the root model for no (or
     * an empty) path; `undefined` when the path is no relation.
     *
     * Required with key resolvers (the adapter reads the model of the
     * records at a relation path through it): an adapter with key
     * resolvers and a metadata lacking it is refused
     * (`key-resolver:metadata`).
     */
    getModel?(path?: string): string | undefined;

    /**
     * Whether `model` has a field (scalar or relation) called `name`.
     *
     * Required with key resolvers, like `getModel`: a key resolver
     * claiming a name, or a name below one, the model of its records has
     * a field of is refused when the key is read (`key-resolver:overlap`).
     */
    hasField?(model: string, name: string): boolean;

    /**
     * The fields of the primary key of `model` (its `@id`, or the fields
     * of its `@@id`), `undefined` when unknown.
     *
     * Optional: a key resolver whose loads select no field of a level
     * the fieldset narrows to its keys selects the primary key there;
     * without it such a level is refused (`key-load:primary-key`).
     */
    getPrimaryKey?(model: string): string[] | undefined;
}

/**
 * Anything a datamodel can be read from:
 *
 * - `Prisma.dmmf.datamodel` (models as an array), or any hand-written
 *   object of the same shape,
 * - `client.$datamodel` / `client._runtimeDataModel` (models as a
 *   record keyed by name),
 * - a `PrismaClient` instance, which carries the latter.
 *
 * The client paths prefer the public `$datamodel` reflection surface
 * (proposed in prisma/prisma#19392, implemented by prisma/prisma#29792)
 * and fall back to `_runtimeDataModel`, a private but long-stable
 * client internal verified against real generated clients by the
 * engine-backed test suite. The datamodel shapes are the
 * private-API-free path.
 */
export type DatamodelInput = Datamodel | object;

/**
 * A model delegate (`prisma.user`), or a plain model name (`'User'`).
 * The delegate resolves through its public field references, with the
 * runtime `$name` marker as the primary source.
 */
export type ModelInput = string | { fields: object };
