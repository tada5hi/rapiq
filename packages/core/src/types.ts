/*
 * Copyright (c) 2022.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

export type ObjectLiteral = Record<string, any>;

/**
 * The outcome of a step that can refuse its input: the data it read,
 * or what it refuses with. The error is always an object: issue data
 * such as `{ code }` for a rejection of client input (no `Error` is
 * built), an `Error` for a caught exception.
 */
export type Result<T, E extends object = Error> = {
    success: true,
    data: T,
} | {
    success: false,
    error: E,
};
export type ObjectLiteralKeys<T extends Record<PropertyKey, any>> = {
    [K in keyof T as `${K & string}`]: T[K];
};

export type MaybeAsync<T> = T | Promise<T>;

export type ArrayItem<Type> = Type extends Array<infer Item> ? Item : Type;

export type IsArray<Type> = Type extends Array<any> ? Type : never;
export type Scalar = string | number | boolean | undefined | null;
export type IsScalar<T> = T extends string | number | bigint | boolean | undefined | null ? T : never;

export type KeyWithOptionalPrefix<T, O extends string> = T extends string ? (`${O}${T}` | T) : never;

export type PrevIndex = [never, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/**
 * A property counts as a leaf when it is scalar-like (Scalar, bigint, Date) or an
 * index-signature record with no known literal keys (e.g. a JSON column
 * typed Record<string, any>). `null`/`undefined` are stripped before the
 * structural checks so nullable/optional columns resolve like their
 * non-nullable counterparts.
 */
type IsLeafValue<T> = T extends Scalar | bigint | Date ?
    T :
    T extends Record<PropertyKey, any> ?
        string extends keyof T ?
            T :
            never :
        never;

export type SimpleKeys<
    T extends Record<PropertyKey, any>,
> = {
    [Key in keyof T & string]: NonNullable<T[Key]> extends IsLeafValue<NonNullable<T[Key]>> ?
        `${Key}` :
        never;
}[keyof T & string];

/**
 * The keys of `T` that are explicitly declared, with the `string`/`number`
 * index signatures of a "bag" type stripped out. A pure `Record<string, any>`
 * has none; an entity that merely *carries* an index signature (e.g.
 * `{ id: string; name: string; [key: string]: any }`) still keeps its literal
 * keys. Relies on a homomorphic mapped type iterating the declared members, so
 * the `as`-filter removes the index signature without collapsing the literals.
 */
type KnownKeys<T> = keyof {
    [K in keyof T as string extends K ? never : number extends K ? never : K]: 0
};

/**
 * A property is traversed as a nested branch only when it is a record with
 * known literal keys. Index-signature records (e.g. JSON columns typed
 * Record<string, any>) stay leaves — recursing into them would produce
 * unbounded `${string}` key unions.
 */
type IsRecursiveValue<T> = T extends Date ?
    never :
    T extends Record<PropertyKey, any> ?
        string extends keyof T ?
            never :
            T :
        never;

/**
 * A property is a *resource* (relation target) when it is a record that carries
 * at least one explicitly-declared key. Proper records qualify, and so does an
 * entity that additionally carries a dynamic-attribute index signature (see
 * #789): the bag guard {@link IsRecursiveValue} still stops the recursion,
 * but it must not drop the relation key itself. A pure index-signature bag
 * (`Record<string, any>`, e.g. a JSON column) has no declared structure and is
 * therefore not a relation — it stays a leaf field.
 */
type IsRecordValue<T> = T extends Date ?
    never :
    T extends Record<PropertyKey, any> ?
        [KnownKeys<T>] extends [never] ?
            never :
            T :
        never;

export type NestedKeys<
    T extends Record<PropertyKey, any>,
    DEPTH extends number = 4,
> = [DEPTH] extends [0] ? never :
    {
        [Key in keyof T & string]: NonNullable<T[Key]> extends Array<infer ELEMENT> ?
            (
                NonNullable<ELEMENT> extends IsRecursiveValue<NonNullable<ELEMENT>> ?
                    `${Key}.${NestedKeys<NonNullable<ELEMENT>, PrevIndex[DEPTH]>}` :
                    `${Key}`
            ) :
            NonNullable<T[Key]> extends IsRecursiveValue<NonNullable<T[Key]>> ?
                `${Key}.${NestedKeys<NonNullable<T[Key]>, PrevIndex[DEPTH]>}` :
                `${Key}`
    }[keyof T & string];

/**
 * The keys of `T` holding an array of leaf values (scalars, dates or
 * index-signature bags): JSON array columns, which an array operator
 * (`size`, `elemMatch`, `all`) can target without a relation.
 */
export type SimpleArrayLeafKeys<
    T extends Record<PropertyKey, any>,
> = {
    [Key in keyof T & string]: NonNullable<T[Key]> extends Array<infer ELEMENT> ?
        (
            NonNullable<ELEMENT> extends IsLeafValue<NonNullable<ELEMENT>> ?
                Key :
                never
        ) :
        never
}[keyof T & string];

/**
 * The keys of `T` holding an array whose elements are no relation
 * records: scalars, dates, index-signature bags or nested arrays. Used to
 * declare JSON array columns (`filters.arrays`), whose array-operator
 * interiors address the elements by opaque paths. An array of records
 * with declared keys is structurally a to-many relation and is excluded,
 * since listing a relation there would switch off its relation gating; a
 * JSON column of such objects is typed with an index-signature element
 * (`Record<string, any>[]`) to be listed. Not recursive: one level of
 * conditional types per key.
 */
export type ArrayKeys<
    T extends Record<PropertyKey, any>,
> = {
    [Key in keyof T & string]: NonNullable<T[Key]> extends ReadonlyArray<infer ELEMENT> ?
        (
            NonNullable<ELEMENT> extends ReadonlyArray<any> ?
                Key :
                [IsRecordValue<NonNullable<ELEMENT>>] extends [never] ?
                    Key :
                    never
        ) :
        never
}[keyof T & string];

export type SimpleResourceKeys<
    T extends Record<PropertyKey, any>,
> = {
    [Key in keyof T & string]: NonNullable<T[Key]> extends Array<infer ELEMENT> ?
        (
            NonNullable<ELEMENT> extends IsRecordValue<NonNullable<ELEMENT>> ?
                Key :
                never
        ) :
        NonNullable<T[Key]> extends IsRecordValue<NonNullable<T[Key]>> ?
            Key :
            never
}[keyof T & string];

/**
 * The keys of `T` holding a pure string-indexed map (`Record<string, unknown>`,
 * optional or nullable), e.g. `attributes: { department: 'sales' }`: a JSON
 * column, or a map an adapter mounts from rows stored elsewhere. A record with
 * declared keys is a resource ({@link SimpleResourceKeys}) and an array of maps
 * is a JSON array column, so neither qualifies. Not recursive: one level of
 * conditional types per key.
 */
export type MapKeys<
    T extends Record<PropertyKey, any>,
> = {
    [Key in keyof T & string]: NonNullable<T[Key]> extends ReadonlyArray<any> ?
        never :
        NonNullable<T[Key]> extends Record<PropertyKey, any> ?
            (
                string extends keyof NonNullable<T[Key]> ?
                    (
                        [KnownKeys<NonNullable<T[Key]>>] extends [never] ?
                            Key :
                            never
                    ) :
                    never
            ) :
            never
}[keyof T & string];

/**
 * The keys of `T` holding an array of records with declared keys, e.g.
 * `attributes: { name: string, value: unknown }[]`: the rows of a side
 * table typed as the relation they are stored in (a TypeORM `OneToMany`),
 * which a key resolver mounts as a map. A to-many relation is
 * structurally the same, so it qualifies too; the schema refuses a
 * wildcard prefix it also declares a relation. An array of maps is a
 * JSON array column ({@link ArrayKeys}) and does not qualify. Not
 * recursive: one level of conditional types per key.
 */
export type RowArrayKeys<
    T extends Record<PropertyKey, any>,
> = {
    [Key in keyof T & string]: NonNullable<T[Key]> extends ReadonlyArray<infer ELEMENT> ?
        (
            [IsRecordValue<NonNullable<ELEMENT>>] extends [never] ?
                never :
                Key
        ) :
        never
}[keyof T & string];

/**
 * The wildcard allow-list entries of `T` (`'attributes.*'`): one per
 * string-indexed map property ({@link MapKeys}) and per property typed
 * as the rows a key resolver mounts as a map ({@link RowArrayKeys}). A
 * wildcard admits every key below its prefix, dots included.
 */
export type WildcardKeys<
    T extends Record<PropertyKey, any>,
> = `${MapKeys<T> | RowArrayKeys<T>}.*`;

/**
 * The keys below the wildcard prefixes of `T` (`attributes.department`,
 * `attributes.app.theme`): what a wildcard allow-list entry
 * ({@link WildcardKeys}) admits. Below a to-many relation (an array of
 * records, see {@link RowArrayKeys}) every dotted key is admitted, so a
 * misspelled field of such a relation is no type error in this form.
 */
export type MapEntryKeys<
    T extends Record<PropertyKey, any>,
> = `${MapKeys<T> | RowArrayKeys<T>}.${string}`;

/**
 * Keys a `fields` projection may list: scalar/leaf columns ({@link SimpleKeys})
 * plus record/array-shaped keys ({@link SimpleResourceKeys}). The latter covers
 * concrete-typed json columns (e.g. `{ k: string }[]`) — single columns at the
 * database level that {@link SimpleKeys} would otherwise reject. Index-signature
 * json (`Record<string, any>`) is already a {@link SimpleKeys}.
 *
 * A json column and a relation are structurally identical at the type level, so
 * relation keys are admitted here too. List only column-backed keys in `fields`;
 * relations belong in the `relations` allow-list (`include`). A relation key that
 * reaches a backend's `fields` is caller error — it is not a selectable column.
 */
export type FieldKeys<
    T extends Record<PropertyKey, any>,
> = SimpleKeys<T> | SimpleResourceKeys<T>;

export type NestedResourceKeys<
    T extends Record<PropertyKey, any>,
    DEPTH extends number = 4,
> = [DEPTH] extends [0] ? never :
    {
        [Key in keyof T & string]: NonNullable<T[Key]> extends Array<infer ELEMENT> ?
            (
                NonNullable<ELEMENT> extends IsRecordValue<NonNullable<ELEMENT>> ?
                    (
                        NonNullable<ELEMENT> extends IsRecursiveValue<NonNullable<ELEMENT>> ?
                            Key | `${Key}.${NestedResourceKeys<NonNullable<ELEMENT>, PrevIndex[DEPTH]>}` :
                            Key
                    ) :
                    never
            ) : NonNullable<T[Key]> extends IsRecordValue<NonNullable<T[Key]>> ?
                (
                    NonNullable<T[Key]> extends IsRecursiveValue<NonNullable<T[Key]>> ?
                        Key | `${Key}.${NestedResourceKeys<ArrayItem<NonNullable<T[Key]>>, PrevIndex[DEPTH]>}` :
                        Key
                ) :
                never
    }[keyof T & string];

export type TypeFromNestedKeyPath<
    T extends Record<PropertyKey, any>,
    Path extends string,
    DEPTH extends number = 4,
> = [DEPTH] extends [0] ? never :
    {
        [Key in Path & string]: Key extends keyof T ?
            (
                NonNullable<T[Key]> extends Array<infer ELEMENT> ?
                    ELEMENT :
                    T[Key]
            ) :
            Key extends `${infer P}.${infer S}` ?
                (P extends keyof T ?
                    (
                        NonNullable<T[P]> extends Array<infer ELEMENT> ?
                            (
                                NonNullable<ELEMENT> extends Record<PropertyKey, any> ?
                                    TypeFromNestedKeyPath<NonNullable<ELEMENT>, S, PrevIndex[DEPTH]> :
                                    never
                            ) :
                            NonNullable<T[P]> extends Record<PropertyKey, any> ?
                                TypeFromNestedKeyPath<NonNullable<T[P]>, S, PrevIndex[DEPTH]> :
                                never
                    ) :
                    never
                ) :
                never;
    }[Path];
