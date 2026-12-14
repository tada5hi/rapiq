# Schemas & Validation

A `Schema<RECORD>` is the receiving side's contract: it declares, per parameter, what a client **may** request. Parsers consult it *while* parsing. Most parameters drop input outside the allow-lists by default and throw when `throwOnFailure` is set; expression filters always reject schema-key violations. Without a schema, a parser accepts any syntactically valid input; with one, the query that reaches your database is guaranteed to stay inside the contract.

## Defining a schema

```typescript
import { SchemaRegistry, defineSchema } from '@rapiq/core';

type User = {
    id: number,
    name: string,
    email: string,
    age: number,
    realm: Realm,
    items: Item[],
};

const userSchema = defineSchema<User>({
    name: 'user',
    fields: {
        allowed: ['id', 'name', 'email', 'age'],
        default: ['id', 'name'],
    },
    filters: {
        allowed: ['id', 'name', 'age'],
    },
    relations: {
        allowed: ['realm', 'items'],
    },
    sorts: {
        allowed: ['id', 'name', 'age'],
        default: { id: 'DESC' },
    },
    pagination: {
        maxLimit: 50,
    },
    schemaMapping: {
        realm: 'realm',
        items: 'item',
    },
});
```

Field keys are typed against `RECORD` via recursive key paths: `allowed` and `default` autocomplete and type-check. `null`/`undefined` are unwrapped before traversal, so nullable or optional relations (`realm: Realm | null`) type-check like their non-nullable counterparts. Index-signature records (JSON columns such as `data: Record<string, any>`) count as selectable/filterable leaf keys and are not traversed as nested branches.

## Top-level options

| Option | Type | Description |
|---|---|---|
| `name` | `string` | Registry key; also used to resolve nested schemas. |
| `throwOnFailure` | `boolean` | Throw on disallowed input instead of dropping it. Inherited by every sub-schema that doesn't set its own value. |
| `strict` | `boolean` | A parameter without an explicit allow-list rejects all client input instead of permitting any syntactically valid key. Inherited like `throwOnFailure`. See [Strict mode](#strict-mode). |
| `schemaMapping` | `Record<string, string>` | Maps a relation name to a registered schema name, so nested input (`realm.name`) validates against the related record's schema. |
| `indexes` | `string[][]` | Ordered column lists of the record's storage indexes, own-table keys only. Inert on its own; the `filters` and `sorts` sub-schemas opt into enforcement via `indexed`. See [Indexes](#indexes). |
| `types` | `Record<string, FieldType>` | The type of a field, keyed like the allow-lists. Published by `describe()`; filter values of a typed field are cast or refused. See [Field types](#field-types). |

## Per-parameter options

Every sub-schema also accepts its own `throwOnFailure` and `strict`.

| Parameter | Options |
|---|---|
| `fields` | `allowed`, `default`, `required` ([columns every read fetches](/guide/fields#required-columns)), `mapping` (alias to field), `validate` / `validateMany` ([per-key hooks](#validate-hooks-parse-context)) |
| `filters` | `allowed`, `default` (a default condition), `mapping`, `validate` (per-filter validation hook), `relations` (relations a filter key may traverse; defaults to `relations.allowed`), `arrays` ([JSON array columns](/guide/filters#array-columns) an array operator may target), `caseSensitive` ([exact-equality opt-out](/guide/filters#case-sensitivity)), `indexed` ([index enforcement](#indexes)) |
| `relations` | `allowed`, `default` ([default includes](/guide/relations#default-includes)), `mapping`, `validate` / `validateMany` ([per-key hooks](#validate-hooks-parse-context)) |
| `sorts` | `allowed`, `default`, `relations` (relations a sort key may traverse; defaults to `relations.allowed`), `mapping`, `validate` / `validateMany` ([per-key hooks](#validate-hooks-parse-context)), `indexed` ([index enforcement](#indexes)) |
| `pagination` | `maxLimit` |
| `groups` | `allowed` (bare columns), `functions` (built-in `bucket` or [named functions](/guide/grouping#named-functions)), `validate` ([per-term hook](/guide/grouping#validate-hooks)); fail-closed, see [Declaring what may be grouped](/guide/grouping#declaring) |
| `aggregates` | `functions` (built-in `count` / `sum` or named functions), `validate` (per-term hook); fail-closed |

A `mapping` alias replaces the head of a key. The segments below it sit in the related schema, which applies its own `mapping`: with `mapping: { owner: 'items', alias: 'secret' }`, the key `owner.alias` resolves to `items.alias`, not `items.secret`, in every dialect.

An alias may itself be dotted. Where a parser resolves the whole key at once, the head is the longest leading run of segments the schema declares as an alias: filters in the expression and mongo dialects. Simple filters, and fields and sorts in every dialect, split the key at its first segment before resolving it, so only a single-segment alias applies there. With `mapping: { owner: 'items', 'owner.tag': 'realm.name' }`, the filter key `owner.tag` resolves to `realm.name` in the expression and mongo dialects, but to `items.tag` in simple filters and in fields and sorts. `owner.id` resolves to `items.id` everywhere. Simple filters refuse a key with an empty segment (`realm..name`, `.id`) or an escaped dot even when the whole key is a declared alias, since splitting it would read another key: such a key is dropped, or reported under `throwOnFailure`.

Standalone factories exist for each parameter (`defineFieldsSchema`, `defineFiltersSchema`, `defineRelationsSchema`, `defineSortsSchema`, `definePaginationSchema`, `defineGroupsSchema`, `defineAggregatesSchema`), useful when calling a single parameter parser directly. Passed to `defineSchema`, such an instance is copied: the schema stamps its name, failure policy, strict mode, types and indexes on its own copy, so one instance can serve several schemas without them overwriting each other, and the instance itself stays unchanged. `groups` and `aggregates` accept neither `throwOnFailure` nor `strict`: every rejection fails the parse, and a bound schema without their block permits nothing.

::: tip Empty vs. absent
`allowed: []` blocks the parameter entirely; **omitting** `allowed` permits everything, unless [strict mode](#strict-mode) is on. Be deliberate about which one you mean.
:::

### Wildcard entries {#wildcards}

An open key set (keys created at runtime, such as custom attributes or the keys of a JSON column) cannot be listed name by name. A wildcard entry `'<prefix>.*'` in the `allowed` list of `fields`, `filters` or `sorts` admits every key below `<prefix>`:

```typescript
defineSchema<User>({
    name: 'user',
    fields: {
        allowed: ['id', 'name', 'attributes.*'],
        default: ['id', 'name'],
    },
    filters: { allowed: ['id', 'attributes.*'] },
    sorts: { allowed: ['id', 'name'] }, // no wildcard: sort=attributes.x is refused
});
```

- **One key.** Everything after `<prefix>.` is one key, dots included: `attributes.app.theme` is the key `app.theme` below `attributes`, never a relation path.
- **Free-form grammar.** A key is data, not a column name, so its segments take a wider grammar: letters, digits and `_`, plus `-` and `:` anywhere but the first or last character (`[A-Za-z0-9_](?:[A-Za-z0-9_:-]*[A-Za-z0-9_])?`). `app-theme`, `2fa`, `oidc:sub` and `tags.0` are addressable in all three dialects; a segment named `__proto__`, `constructor` or `prototype`, an empty segment (`attributes..x`, `attributes.`) and any other character are refused with `keyInvalid`. In the expression dialect a segment spelled like a keyword of the grammar (`eq`, `in`, `size`, `null`, ...) reads as that keyword, so such a key can only be filtered in the simple or mongo dialect, and a key outside the free-form grammar (`attributes.-x`, `attributes.x.`) is refused there with `syntaxInvalid` rather than `keyInvalid`, since its tokenizer cannot read it.
- **Wherever the schema applies.** A wildcard is part of its schema, so it applies below a relation too: on a `user_role` root, `include=user&fields[user]=attributes.department` and `filter[user.attributes.department]=sales` resolve against the `user` schema through `schemaMapping`.
- **Hooks see the full name.** The `validate` / `validateMany` hooks receive `attributes.department`, the filters hook a leaf with `field: 'attributes.department'` (relative to the schema owning it). A whole-prefix read (`fields=attributes`) is judged once under its wildcard entry, `attributes.*`; its condition verdict hides the keys whose suffix fails it (see [fields](/guide/fields#wildcards)).
- **Per parameter.** Each allow-list declares its own wildcards. A key below the prefix in a parameter without one (`sort=attributes.x` above) is a `keyPathNotAllowed` violation, even when a registered schema carries the prefix's name: the prefix is no relation in any parameter. `groups` and `aggregates` take none: a grouping or a measure needs a known column.
- **Checked at definition time.** `defineSchema()` throws a `SchemaError` (`ErrorCode.SCHEMA_WILDCARD_INVALID`) for a malformed entry (`'*'`, `'.*'`, `'attributes.**'`, `'attributes.*.x'`), a prefix that is not one valid property name (`'a.b.*'`, `'__proto__.*'`), a wildcard in a `default` (`fields.default`, `sorts.default`: a default names keys rather than admitting them), and a prefix the schema also declares a relation (`relations.allowed`, `relations.default` or `schemaMapping`). A wildcard prefix is no relation: an include of it is refused like a relation the schema does not permit, and `fields=<prefix>` reads its keys.

In a typed schema, a wildcard entry is admitted for a property typed as a string-indexed map (`attributes?: Record<string, unknown>`) or as the rows a [key resolver](/guide/key-resolvers) mounts as a map (`attributes: { name: string, value: unknown }[]`, a TypeORM `OneToMany` side table). `defineQuery<User>()` types the keys below such a prefix in `fields` (`['attributes.department']`) and as flat `filters` keys (`{ 'attributes.department': 'sales' }`, with an untyped value; a declared row property, `attributes.name` for the rows above, keeps its declared value type). A to-many relation is typed like such rows, so below one a misspelled dotted key is no type error in those two forms; the nested forms (`fields: { items: ['name'] }`) still check it.

Where the keys are stored is the adapter's business. See [fields](/guide/fields#wildcards) for the whole-prefix read.

`FieldsSchema.covers(key)` and `FiltersSchema.covers(key)` answer what the parser would accept for a key: everything `isValid` accepts, plus a key below a declared wildcard prefix whose rest passes the free-form grammar (`covers('attributes.team')` is true for `'attributes.*'`, `covers('attributes.__proto__')` is not). `isValid` keeps its meaning of an exact listed key. `covers` answers for a canonical key (no alias `mapping` applies), and a reserved segment (`__proto__`, `constructor`, `prototype`) is never covered, an undeclared allow-list included. Without lists, a strict schema covers nothing.

### Reserved names {#reserved-names}

A key segment named `__proto__`, `constructor` or `prototype` is never a key: as a column or a relation segment it is refused with `keyInvalid` in fields, filters, sorts and relations, in every dialect and whatever the allow-list says, under the usual [drop-vs-throw policy](#failure-behavior-drop-vs-throw) (an object nested below such a name in legacy simple filter input is hostile input and fails the parse with `inputInvalid`).

## Field types {#field-types}

`types` declares what a field holds, so `describe()` can publish it and the filters of the schema can read their values by it (see [Filters: field types](/guide/filters#field-types) for the cast table, operator rules and refusals):

```typescript
defineSchema<User>({
    name: 'user',
    filters: { allowed: ['id', 'name', 'age', 'role', 'birthday', 'createdAt', 'attributes.*'] },
    types: {
        id: { type: 'string', format: 'uuid' },
        name: 'string',
        age: 'integer',
        role: { type: 'string', enum: ['admin', 'member'] },
        birthday: { type: 'string', format: 'date' },
        createdAt: 'date',
        'attributes.*': 'string',
    },
});
```

A field type follows OpenAPI: `type` names the JS value a filter operand carries in the parsed query, `format` and `enum` only restrict it. A short name is the object `{ type: name }`.

```typescript
type FieldType =
    | 'string' | 'number' | 'integer' | 'bigint' | 'boolean' | 'date' | 'json'
    | { type: 'string', format?: 'date' | 'date-time' | 'uuid' }
    | { type: 'string', enum: [string, ...string[]] }
    | { type: 'number' | 'integer', enum?: [number, ...number[]] }
    | { type: 'bigint' | 'boolean' | 'date' | 'json' };
```

| Declaration | Value in the AST | Check |
|---|---|---|
| `'string'` | the text, as written | none |
| `{ type: 'string', format: 'date' }` | an RFC 3339 full-date string (`'2024-01-01'`), as written | a calendar day; a time or a `Date` is refused |
| `{ type: 'string', format: 'date-time' }` | the UTC ISO string (`'2024-01-01T10:00:00.000Z'`), digits past milliseconds kept as written | a timestamp or a `Date`; a bare date is refused |
| `{ type: 'string', format: 'uuid' }` | the canonical lowercase uuid | any spelling Postgres reads |
| `{ type: 'string', enum: [...] }` | the member, in its own spelling | a member, case-folded unless `filters.caseSensitive` |
| `'number'`, `'integer'` | a number | finite numeric text, a number or a `BigInt`; `integer` a safe integer |
| `{ type: 'number' \| 'integer', enum: [...] }` | the member | a member, by value |
| `'bigint'` | a `BigInt` | integer text, a safe integer or a `BigInt` in the signed 64-bit range |
| `'boolean'` | `true` or `false` | `true`/`false`, case-insensitive |
| `'date'` | a `Date` | a `Date`, an ISO timestamp (offset applied, zone-less is UTC) or a bare date (UTC midnight); digits past milliseconds (unless all zeros) and epoch numbers are refused |
| `'json'` | the operand read with `deserialize` (destr): `'7'` is `7`, `'"7"'` the string `'7'`, `'John'` stays `'John'` | a scalar; an object, an array or a non-finite number is refused in equality, ordering and membership |

- **`date` or `format: 'date'`.** The `'date'` type gives the adapters a `Date` to bind; `{ type: 'string', format: 'date' }` keeps a calendar day as a string, so a date-only column matches that day in every time zone. A string format stays a string in the AST: read one into a `Date` with `toDate()` from `@rapiq/core` where the application needs an instant.
- **`json` quoting.** A string `deserialize` would read as another value (`'7'`, `'true'`, `'null'`) has to travel as a JSON string literal (`'"7"'`); the schema-aware URL encoders quote it that way. The mongo dialect is the exception: its values are already typed JSON, so a string there (`{ payload: '7' }`) stays the string as given. `@rapiq/core` exports `serialize` and `deserialize`, the pair the cast and the encoders use.
- **Bigint.** A `bigint` value is a JS `BigInt` in the parsed query: the adapters bind it as a 64-bit integer, and the URL encoders write it as its digits (on an untyped field only within the safe integer range, which the decoder reads back exactly).
- **Keys** are the resolved names after `mapping`, typed against the record, like the allow-lists: every column key `fields.allowed` takes, an object or record-array JSON column (`payload: { k: string }`, `args: { k: string }[]`) included. A [wildcard entry](#wildcards) (`'attributes.*'`) types every key below its prefix. For a key, the exact entry wins over a wildcard, and among wildcards the longest prefix wins.
- **Each schema owns its map.** `author.name` is typed by the related schema reached through `schemaMapping`, not by the root; the interior of a JSON array column has no types.
- **Arrays.** A key listed in `filters.arrays` may only be typed `'json'`; any other type is refused at definition time.
- **Checked at definition time.** An unknown type name or format, an empty enum, a member of another type than the enum's, `format` next to `enum`, an unknown key in the object, a reserved segment or a non-`json` type on an arrays entry throws a `SchemaError` (`SCHEMA_FIELD_TYPE_INVALID`); a malformed wildcard key throws `SCHEMA_WILDCARD_INVALID`.
- **Optional.** A schema without `types` behaves exactly as before, and a parse or encode that supplies no schema never reads a type, unless a filters parse is given [`types` alone](/guide/filters#types-without-a-schema).
- **Described.** `describe().types` is the declared map in the object form (`'integer'` is published as `{ type: 'integer' }`), or `null`, cloned like every other list. `normalizeFieldType()` gives the same form, `stringifyFieldType()` the spelling messages use.

### From a JSON Schema {#field-types-json-schema}

When a validation schema already describes the record, `deriveFieldTypesFromJsonSchema()` reads the map off its JSON Schema (draft 2020-12, draft-07 or OpenAPI 3.x), so the output of validup, zod (`toJSONSchema`), TypeBox or valibot works alike. It is plain data in and out, so a spread entry overrides a derived one:

```typescript
import { defineSchema, deriveFieldTypesFromJsonSchema } from '@rapiq/core';

defineSchema<User>({
    name: 'user',
    types: {
        ...deriveFieldTypesFromJsonSchema(userJsonSchema),
        createdAt: 'date',
    },
});
```

| JSON Schema | Field type |
|---|---|
| `string` | `'string'` |
| `string` with `format: 'date' \| 'date-time' \| 'uuid'` | `{ type: 'string', format }`; any other format is a plain `'string'` |
| `number`, `integer`, `boolean` | the same name; `number` next to `integer` is `'number'` |
| `enum`, `const` | `{ type, enum }` of the named type, or of the type the members share; both together are the `const`, if the enum admits it |
| `object`, `array` | `'json'` |
| `anyOf`, `oneOf` whose branches share a type | that type: enums join their members (a union of literals is an enum), a format survives when every branch carries it |

- **Only the top-level `properties`** are read; a nested object is a `json` column, and the keys of a relation are typed by the related schema. A relation the JSON Schema nests as an object also comes out as `json`: drop its entry (`const { realm, ...types } = deriveFieldTypesFromJsonSchema(schema)`) so `describe()` does not publish it as a column.
- **`null` is skipped** in every spelling (`['string', 'null']`, `nullable: true`, a `{ type: 'null' }` branch of `anyOf`/`oneOf`, a `null` enum member): a null check needs no type.
- **Local `$ref`s** (`#/$defs/...`, `#/definitions/...`) and a single `allOf` branch are followed, at the root too. Keywords next to them apply as well (`{ $ref: '#/$defs/Text', format: 'date-time' }` is a date-time string), except next to a `$ref` under a root `$schema` naming draft-04 to draft-07, which ignore them; a type keyword both set differently leaves the property untyped. Keywords that never change a type (annotations, bounds such as `minLength`) are ignored.
- **Untyped, not refused.** A property no field type describes (a union of types, a remote or cyclic `$ref`, several `allOf` branches, both `anyOf` and `oneOf` or a type keyword next to one, an enum of mixed types) or whose name no filter key can address (`x-y`, `a.b`, a reserved name) gets no entry, as if it were not declared. An input describing no object with `properties` (or whose root `type` excludes `object`) throws a `SchemaError` (`SCHEMA_FIELD_TYPE_INVALID`).
- **Not derivable.** JSON Schema describes the wire, so it has no `bigint` and no `date` (a JS `Date`): a timestamp comes out as `{ type: 'string', format: 'date-time' }`. Spread an override where the column needs one of them.
- **Write models are fine.** A validation schema usually describes the create or update body; a key a client cannot filter on is harmless in `types`.

`defineSchemaWithEntity`, `defineSchemaWithModel` and `defineSchemaRegistryWithDatamodel` derive the map from column metadata with `types: 'inherit'`, and the schema asserts check a declared map against the columns: see the [TypeORM](/packages/adapter-typeorm#field-types), [Prisma](/packages/adapter-prisma#field-types) and [Drizzle](/packages/adapter-drizzle#field-types) pages.

## Defaults

Defaults fill the gaps when a client sends nothing (or nothing valid) for a parameter:

- `fields.default`: the selection when no fields are requested; `+`/`-` modifiers in client input extend/shrink it instead of replacing it.
- `filters.default`: a condition applied when the client sends no filters.
- `sorts.default`: the order applied when nothing valid was requested.
- `relations.default`: the includes applied when the client sends none; any client include replaces them.
- `pagination.maxLimit`: doubles as the applied limit when the client requests none.

A parameter absent from the input is still parsed, so defaults always apply, even when the client sends nothing at all.

## Strict mode

By default, a parameter whose schema declares no allow-list is **open**: any syntactically valid key passes. `strict: true` inverts that: a parameter accepts client input only for explicitly declared keys:

```typescript
const userSchema = defineSchema<User>({
    name: 'user',
    strict: true,
    filters: { allowed: ['id', 'name'] },
    // fields/relations/sorts declare nothing -> client input for them is rejected
});
```

Per parameter, "declared" means:

| Parameter | Client input accepted when |
|---|---|
| `fields` | `allowed` or `default` is set (validated against both lists) |
| `filters` | `allowed` is set (a `default` condition alone still applies, but clients cannot filter); an array operator on a non-relation field additionally needs that field in [`arrays`](/guide/filters#array-columns) |
| `sorts` | `allowed` or `default` is set (the allow-list derives from the default's keys) |
| `relations` | `allowed` or `default` is set (default entries count as allowed) |
| `pagination` | always; `maxLimit` remains the only constraint |
| `groups` / `aggregates` | not affected: a bound schema is fail-closed for them with or without strict mode |

Schema defaults are unaffected: dropped client input falls back to `default` values exactly as if the parameter had been absent.

`strict` can also be set per parse call, overriding the schema setting, including parsing **without** a schema, which then rejects every client-driven parameter:

```typescript
parser.parse(input, { schema: 'user', strict: true });
```

::: warning Migrating from typeorm-extension?
typeorm-extension **disables** any parameter whose `allowed`/`default` options are missing. rapiq's default is the opposite (open). Enable `strict: true` to keep closed-by-default semantics; see the [migration guide](/guide/migration-typeorm-extension).
:::

## Indexes {#indexes}

A schema can declare which storage indexes exist for its record and require client queries to use them, so a client cannot force a full table scan by filtering or sorting on unindexed columns:

```typescript
const userSchema = defineSchema<User>({
    name: 'user',
    indexes: [
        ['realm_id', 'created_at'],
        ['email'],
    ],
    filters: { indexed: true },     // true | 'anchor' | 'cover'
    sorts: { indexed: true },
});
```

`indexes` lists each index as its ordered column sequence: own-table keys only (a composite index never spans tables), resolved names (after `mapping`). A key a [key resolver](/guide/key-resolvers) serves from a side table (`['locale']`), or the wildcard entry of a served prefix (`['attributes.*']`, every key below it), is an entry of its own, backed by the side table's index: an entry naming a wildcard entry next to another key is refused when the schema is defined. With TypeORM, `assertSchemaMatchesEntity` [verifies such entries](/packages/adapter-typeorm#served-keys-in-indexes). The declaration alone is inert; each parameter opts in via `indexed`, and it also appears in [`describe()`](#describing-a-schema).

**Filters.** With `indexed: true` (alias `'anchor'`), every AND group of the final parsed tree must contain at least one conjunct whose field is the leading column of a declared index: that index narrows the row set, and every other conjunct, leaf or compound, is residual filtering that need not be index-served on its own. An `or(...)` that has to carry the group itself (as the root, an OR branch, or the anchoring conjunct) passes only when every branch passes, since a database can only avoid a scan on an OR when each branch is indexed. With `indexed: 'cover'`, additionally every filtered field must be index-served: per relation path, the AND group's field set must equal a leftmost prefix (as a set, since AND order is meaningless) of one declared index.

**Sorts.** With `sorts: { indexed: true }`, the requested keys must equal, in order, a leftmost prefix of one declared index. Directions are ignored, and all keys must share one relation path: no single index anywhere serves cross-table ordering.

**The check is structural.** Operators, negation and case folding are deliberately ignored: which operators an index can serve differs per engine (a Postgres trigram index serves `contains`, a hash index only equality, an expression index changes the picture entirely), so rapiq trusts the declaration and enforces combinations only. Declare only what your storage actually serves. With TypeORM, [`assertSchemaMatchesEntity`](/packages/adapter-typeorm#declared-indexes) checks each declaration against the entity's real indexes at boot, so the promise cannot drift away from the schema it describes. It also accepts [key-value table](/packages/adapter-typeorm#key-value-tables) names as keys.

**Relations.** A dotted key such as `items.title` checks the declaration of the schema governing `items` (resolved through the registry and `schemaMapping`), so each schema declares its own indexes. A governing schema without a declaration contributes no anchors and fails cover mode.

**Server-authored conditions.** The filters `default` and sorts defaults bypass the check, and the check runs on the final tree after [`validate` hooks](#validate-hooks-parse-context): a policy residual that conjoins an indexed condition (e.g. `eq('realm_id', actorRealm)`) legitimately anchors the executed query.

**Failure** follows the standard [drop vs. throw](#failure-behavior-drop-vs-throw) policy: a violating parameter is dropped whole (filters fall back to the `default`, sorts to their defaults), or throws a typed error with code `KEY_COMBINATION_NOT_INDEXED` under `throwOnFailure`. Two guardrails harden the filters drop path: a violating tree that carries a [preserved](/guide/filters#schema-options) condition refuses to drop it and throws `SCHEMA_PRESERVED_CONDITION_PRUNED` (mirroring relation pruning), and a violation on a schema without a filters `default` always throws, since dropping to an empty filter set would execute exactly the unfiltered scan the policy exists to prevent.

::: warning Footgun
`indexed` without any reachable `indexes` declaration (own or on related schemas) can never be satisfied: every non-empty request drops to the `default`, or throws when there is none. Declaring `indexes: []` means exactly that: nothing is indexed.
:::

## Validate hooks and parse context {#validate-hooks-parse-context}

Allow-lists are static, decided when the schema is defined. The `validate` hooks decide **per request**: every parse/decode call may carry an opaque `context` (typically the authenticated actor), and the `relations`, `fields` and `sorts` sub-schemas may declare a hook that answers for each client-requested key with that context in hand:

```typescript
type Actor = { can: (permission: string) => Promise<boolean> };

const userSchema = defineSchema<User, Actor>({
    name: 'user',
    relations: {
        allowed: ['realm', 'items'],
        // may THIS actor include THIS relation?
        validate: (relation, actor) => actor.can(`${relation}_read`),
    },
    schemaMapping: { items: 'item' },
});

const query = await parser.parseAsync(input, { schema: 'user', context: actor });
// or, at the transport boundary:
const query = await codec.decodeAsync(req.query, { schema: 'user', context: actor });
```

### The verdict

A hook is invoked once per resolved (alias-mapped, allow-listed) key and answers with one of:

| Return value | Meaning |
|---|---|
| `true` (any truthy value that isn't a condition) | Accept the key. |
| `false` / `undefined` (any falsy value) | Reject it: dropped by default, thrown (`ErrorCode.KEY_VALIDATE_REJECTED`) under [`throwOnFailure`](#failure-behavior-drop-vs-throw). |
| an `ICondition` | Accept the key, but mark its column **visible only on rows satisfying that condition**. `fields` only; see [Condition verdicts](#condition-verdicts). For a whole-prefix read (`attributes.*`) it is a [name suffix condition](/guide/fields#wildcards) instead: it hides the keys below the prefix that fail it. |
| a `Promise` of any of the above | Same meaning, but the call must go through `parseAsync()` / `decodeAsync()`. |

An inspect-only hook must therefore end with `return true`: a hook that falls off the end returns `undefined` and rejects every key.

### Where the key sits: the scope argument

Every hook receives a third argument describing *where* the key sits, so it can branch on position and not only on name:

```typescript
type KeyValidationScope = {
    parameter: 'fields' | 'filters' | 'pagination' | 'relations' | 'sorts',
    path: string,       // dotted relation path of the governing schema; '' at the query root
    schema?: string,    // registered name of that schema; undefined for an inline schema
};
```

`parameter` lets one hook factory serve `fields` and `sorts`. `path` distinguishes the positions a single schema occupies in one query: the root, `'items'`, `'items.realm'`. Here the `user` schema is reachable twice, and `email` is readable only on the collection itself, not when the same record hangs off an item:

```typescript
const userSchema = defineSchema<User, Actor>({
    name: 'user',
    fields: {
        allowed: ['id', 'name', 'email'],
        validate: (field, actor, scope) => field !== 'email' || scope.path === '',
    },
    relations: { allowed: ['items'] },
    schemaMapping: { items: 'item' },
});

const itemSchema = defineSchema<Item, Actor>({
    name: 'item',
    fields: { allowed: ['id', 'title'] },
    relations: { allowed: ['owner'] },
    schemaMapping: { owner: 'user' },
});

// fields=email                 -> scope.path === ''             -> accepted
// fields[items.owner]=email    -> scope.path === 'items.owner'  -> rejected
```

### Batched validation with `validateMany`

Instead of `validate`, a sub-schema may declare `validateMany`, invoked **once per position** with every client key resolved there, so an authorization policy is compiled once instead of once per key:

```typescript
const userSchema = defineSchema<User, Actor>({
    name: 'user',
    fields: {
        allowed: ['id', 'name', 'email', 'salary'],
        validateMany: async (names, actor, scope) => {
            const permitted = await actor.permittedFields(scope.schema, names);

            return Object.fromEntries(
                names.map((name) => [name, permitted.includes(name)]),
            );
        },
    },
});
```

- **The batching unit is (governing schema, relation path).** One registered schema governing two positions of the same query (the root and `items.owner`) is asked twice; each position is a distinct authorization question, and each call sees its own `scope`. A `fields` hook can be asked a second time for the same position when its rejections empty a client narrowing: the [fallback](#validate-hooks-parse-context) re-derives the input-less projection and asks about those names in a second batch.
- **`names` holds the keys of one position, not the effective projection.** Deduplicated, in the order they were recorded: never excluded fields (`-email`), never keys the allow-list already rejected. For `relations` and `sorts` it holds client-requested keys only; for `fields` it also holds the names the schema expands into the projection (the `default` or `allowed` expansion), since those reach the response too.
- **A key absent from the returned record is rejected**, mirroring the `undefined`-rejects rule of the per-key hook. Accepted keys must be echoed explicitly. Keys you were not asked about are ignored.
- **The two hooks are mutually exclusive.** Declaring `validate` and `validateMany` on the same sub-schema throws a `SchemaError` (`ErrorCode.SCHEMA_KEY_VALIDATOR_CONFLICT`) when the schema is constructed, rather than silently shadowing one of them.

### Condition verdicts

A `fields` hook may answer with an `ICondition` instead of a boolean. The field is accepted and stays projected, but the condition rides along on the resulting `Field` node (`Field.condition`) and means: *this column is visible only on rows satisfying the condition*.

```typescript
import { eq } from '@rapiq/core';

const userSchema = defineSchema<User, Actor>({
    name: 'user',
    fields: {
        allowed: ['id', 'name', 'email', 'salary'],
        // everyone may ask for salary; only same-realm rows reveal it
        validate: (field, actor) => field !== 'salary' ||
            eq('realm_id', actor.realmId),
    },
});
```

::: warning A condition hides the value of a column, never a row
The condition constrains **the value of that one field**. It never changes which rows the query returns, at the query root or under any relation path. Two rows that differ only in whether they satisfy the condition both come back; the column is simply absent from the one that doesn't. Anything else would turn a projection rule into a silent row filter.
:::

Where the condition is actually applied depends on the backend:

| Backend | Behavior |
|---|---|
| [`@rapiq/adapter-memory`](/packages/adapter-memory) | Honours `Field.condition` **while projecting**: the property is dropped from records that don't satisfy it. |
| [`@rapiq/adapter-sql`](/packages/adapter-sql), [`@rapiq/adapter-typeorm`](/packages/adapter-typeorm) | Project the column **unconditionally**. A selection has to stay a bare `alias.property` for entity hydration, so the condition cannot be pushed into the statement; it is applied **after the fetch**. `TypeormAdapter.findMany()` / `findManyAndCount()` apply it for you. |
| [`@rapiq/adapter-prisma`](/packages/adapter-prisma), [`@rapiq/adapter-drizzle`](/packages/adapter-drizzle) | Serialize plain argument objects, which cannot hide a value either; the condition is applied **after the fetch**. Their `findMany()` / `findManyAndCount()` runners apply it for you. |

::: danger The database backends fail open
On `@rapiq/adapter-sql`, and on the typeorm/prisma/drizzle adapters through `execute()` and a fetch of your own, the column is fetched for every row. Nothing is enforced until you apply the condition to the result; skip that step and the value ships to the client. The runners (`findMany()`, `findManyAndCount()`) of those three adapters take that step; after your own fetch, finish the rows with the output's `complete()` before serializing them (on `@rapiq/adapter-sql`, run them through `redactFieldConditions` of `@rapiq/adapter-memory`, which works in place, or the copying `applyFieldConditions`):

```typescript
const output = adapter.execute(query);
const rows = await queryBuilder.getMany();

await output.complete(rows);
```

`hasFieldConditions(query)` reports whether a decoded query carries any condition, so a response path can assert that no such column ships unredacted. The SQL adapters and the prisma/drizzle serializers force-project every column a condition reads, so the post-fetch pass always has its operands even under a sparse fieldset or a fieldset-narrowed include.

For genuinely secret columns on an entity that is also reachable as an include, prefer a condition over a plain `return false`: a boolean denial only removes the field from the *query*, while a fieldset-free include still hydrates the whole record, leaving nothing for the post-fetch pass to act on. A condition stays attached to the field, so the post-fetch pass strips the value per row wherever the row came from.
:::

`sorts` and `relations` have no value a condition could hide, so a condition returned there is refused rather than silently ignored: it counts as a rejection and follows the failure policy. Narrowing the *rows* of an included relation is a separate, unrelated feature.

A condition is server-side state and has no wire form, so a query carrying one cannot be encoded: `encode()` throws `FEATURE_UNSUPPORTED` (`fields:condition`, or `fields:name-suffix-condition` for a [name suffix condition](/guide/fields#wildcards)) on both URL dialects rather than emitting the bare field name, which would hand the next hop the column on every row. This only affects re-encoding a query you decoded server-side, for example to build pagination links; strip the fields carrying a condition first, or rebuild the link from the original input. The schema-aware encode pass is unaffected, since it discards the conditions its own validation round trip derives.

### Rules that apply to every hook

- **Target-schema authorization.** Hooks run on the canonical (alias-resolved) key against the schema that governs it: `include=items.realm` invokes the *user* schema's hook with `items` and the *item* schema's hook with `realm` (resolved via `schemaMapping`). An include can never bypass the related schema's own gate. The [filters `validate` hook](/guide/filters#schema-options) follows the same rule: `filter[realm.secret]` and a leaf inside `elemMatch(realm, …)` are judged by the *realm* schema's filters hook as `secret`, and by the root schema's filters hook as `realm.secret`.
- **Relations are authorized wherever they are traversed, not only in `include=`.** A dotted `filters` / `fields` / `sorts` key resolves through a relation the backends then auto-join (`filter[items.id]`, `fields[items]`, `sort=items.name`), so the `relations` hook runs for every relation *any* parameter reaches, evaluated **once per distinct relation** across the whole query (deduped with the include-driven checks). Rejecting the relation prunes every dependent key in every parameter together. There is a single authorization point for a join, regardless of which parameter forced it.
- **Rejection follows the failure policy.** Dropped by default, thrown (`ErrorCode.KEY_VALIDATE_REJECTED`) under [`throwOnFailure`](#failure-behavior-drop-vs-throw), naming the full client-facing path. A rejected relation also drops every deeper relation reached through it. A relation's authorization always follows the `relations` sub-schema's own policy, even when the relation was reached through a `filters`/`fields`/`sorts` key.
- **Client input, and the implicit projection.** Schema `default`s are server-authored and bypass the allow-list. A [required column](/guide/fields#required-columns) the client did not ask for is judged like an implicit name; one the allow-list leaves out, or a hook rejects, is fetched as an internal field instead of dropped. `sorts` defaults also bypass the hooks. A `fields` hook judges the implicit projection too (the `default` or `allowed` expansion of a request without `fields`, and the names `+`/`-` modifiers keep from it), since those names reach the response; it drops a rejected implicit name silently, never throwing under `throwOnFailure`. The hook therefore runs on every parse of a schema that declares one, with or without a `fields` parameter: an async fields hook needs `parseAsync()` / `decodeAsync()` even for a request that names no field. A dotted implicit name (`items.secret` in a root `default`) is judged by the related schema's hook under the relation path, as `fields[items]=secret` would be. For `sorts`, a hook that empties the selection leaves it empty (no ORDER BY). For `fields`, an empty selection would be read by every backend as *project everything*, so a hook that empties it falls back to the input-less projection (defaults, or the allow-list expansion), runs the hook on it as on any implicit projection, and subtracts the names it already rejected and the names the client excluded: neither a denial nor a `-` modifier resurrects. Only a client narrowing falls back; a projection the client did not narrow (no `fields`, or only `-` modifiers) has nothing to fall back to. A client input that empties the root or an included relation by itself, before any hook runs (`fields=id,-id`, or a `-` on every name the level would project), falls back the same way: the level is refilled with its input-less projection minus the names the client excluded, the hook judges those as implicit names, and when the excludes leave nothing the parse fails closed with `KEY_VALIDATE_REJECTED`. A schema without `default` and `allowed` projects nothing without input and keeps the empty projection. When the hooks still leave the root or an included relation without a field, the parse fails closed with `KEY_VALIDATE_REJECTED` instead of widening to every column. A schema that uses a deny-capable fields hook should declare `fields.default` so the fallback has something safe to land on.
- **Sync/async mirrors the filters validator.** A hook returning a Promise requires the `parseAsync()`/`decodeAsync()` entry points; the sync paths refuse it with `SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER`.
- **The context is opaque**: typed at the definition site via `defineSchema<RECORD, CONTEXT>` (and `SchemaRegistry<CONTEXT>`), forwarded verbatim from the parse options. Hooks receive `undefined` when the caller supplies none; there is no automatic fail-closed behavior, so a permission hook must guard the context itself and return `false` when it is missing rather than assume an actor is present.

The [filters `validate` hook](/guide/filters#schema-options) participates too: it receives the same context as its second argument. It has its own signature (it inspects, replaces or rejects a parsed `Filter`) and is not part of the key-validation hook pair described above, but it is dispatched the same way: each leaf goes to the hook of the schema that owns its field, and the root schema's hook judges every leaf under its full path as well (see [filters schema options](/guide/filters#schema-options)).

The `groups` and `aggregates` blocks accept a `validate` hook as well, with the same context and sync/async contract. It receives the resolved term node instead of a key name, has no `validateMany` form, and a rejection always fails the parse; see [grouping validate hooks](/guide/grouping#validate-hooks).

## The registry & relations {#the-registry-relations}

The `SchemaRegistry` stores schemas by name and resolves relation paths through `schemaMapping`:

```typescript
const registry = new SchemaRegistry();
registry.add(realmSchema);
registry.add(userSchema);

registry.get('user');                 // Schema<User> | undefined
registry.getOrFail('user');           // throws if missing
registry.getAll();                    // every registered schema
registry.resolve('user', 'items');    // → 'item' schema, via schemaMapping
```

`resolve()` takes the root (a registered name or a schema object, registered or not) and the relation path as separate arguments or as one dotted string (`resolve('user.items')`). Each relation maps to the schema its parent's `schemaMapping` names, else to the schema of its own name, the way a parse resolves it. It answers `undefined` for an unknown root and for any path at or below a relation without a registered schema: `resolve('user', 'unknown.realm')` is `undefined`, even with `realm` registered.

`getAll()` lists every registered schema in registration order, as a fresh array you own: sorting or splicing it changes nothing in the registry, and a later `add()` / `drop()` leaves an array you already hold untouched. Re-registering a name replaces the entry in place and keeps its position; a `drop()` followed by an `add()` moves it to the end. The elements are the same live instances `get()` returns, so one can be handed straight back to a parser or codec. It never throws: an empty registry yields `[]`.

That makes the registry the iteration source for server-side sweeps over the whole queryable surface, such as asserting that every schema's declared [indexes](#indexes) actually cover its allow-lists:

```typescript
const declared = registry.getAll()
    .map((schema) => ({ schema, description: schema.describe() }))
    .filter(({ description }) => description.indexes !== null);
```

Elements are typed `Schema<any>`, because a registry holds a heterogeneous set of record types. Note that `schema.name` stays `string | undefined` on the type level even though `add()` refuses a nameless schema, so keying a lookup off it needs an assertion. Renaming a schema after `add()` leaves the registry key behind, so `get()` keeps resolving it under the name it was registered with.

Hand the registry to a parser (or URL decoder) and reference schemas by name:

```typescript
import { SimpleParser } from '@rapiq/parser-simple';

const parser = new SimpleParser(registry);
const query = parser.parse(input, { schema: 'user' });
```

With the mapping above, input like `fields: { realm: ['name'] }` or `filters: { 'realm.name': 'master' }` is validated against the **realm** schema's allow-lists: each relation owner decides what may be requested of it.

## Describing a schema

`schema.describe()` serializes the declared constraints into a JSON-safe
`SchemaDescription`: the introspection surface an API can return to its
consumers (e.g. under a response `meta` key), so the queryable vocabulary
is discoverable without reading server code:

```typescript
userSchema.describe();
// {
//     name: 'user',
//     strict: false,
//     indexes: null,
//     types: null,
//     fields: { default: ['id', 'name'], allowed: ['id', 'name', 'email', 'age'], required: null },
//     filters: { allowed: ['id', 'name', 'age'], relations: null, arrays: null, caseSensitive: null, indexed: false },
//     pagination: { maxLimit: 50 },
//     relations: {
//         allowed: ['realm', 'items'],
//         default: null,
//         schemas: { realm: 'realm', items: 'item' },
//     },
//     sorts: { allowed: ['id', 'name', 'age'], default: { id: 'DESC' }, relations: null, indexed: false },
//     groups: { allowed: null, functions: null },
//     aggregates: { functions: null },
// }
```

The shape is **normalized**: every schema describes identically, so
consumers can rely on a stable structure:

- a parameter key is present iff the description covers that parameter;
  pass `parameters` to mirror a surface that only processes some of them
  (e.g. a single-record read handling `fields` and `relations` only):
  `schema.describe({ parameters: [Parameter.FIELDS, Parameter.RELATIONS] })`.
  A covered parameter always carries every constraint key;
- within a parameter, a **`null`** constraint was never declared, so the
  fallback semantics apply (syntactic property-name check, or a full
  reject under [strict mode](#strict-mode); `strict` is normalized to
  its effective default, `false`). `groups` and `aggregates` are the
  exception: they are fail-closed, so `null` there means nothing is
  permitted, and only the open argument slots of a function are
  listed ([details](/guide/grouping#describing));
- an **empty array** is an explicit "nothing allowed".

Relation capabilities are not expanded inline: `relations.schemas` names
the schema governing each relation (via `schemaMapping`; an unmapped
relation maps to itself, mirroring registry resolution); nested
vocabulary is looked up on that schema's own description.

Deliberately absent from the output: the filters `default` condition (a
server-injected baseline, not client vocabulary) and the dynamic
`validate`/`validateMany` hooks (e.g. per-actor authorization gates);
the description is the **static upper bound** of what a client may send,
not a per-request effective view. Arrays are cloned, so mutating a
description never touches the schema.

## Failure behavior: drop vs. throw

By default, parsers **drop** what the schema doesn't allow: the query still parses, minus the offending parts. That is the forgiving mode: old clients sending a removed field keep working.

With `throwOnFailure: true` (top-level or per parameter), parsers **throw** instead: the strict mode for APIs that prefer a `400` over a silently narrowed answer:

```typescript
import { isParseError } from '@rapiq/core';

try {
    parser.parse({ filters: { secret: 'x' } }, { schema: 'user' });
} catch (e) {
    if (isParseError(e)) {
        // e.code === 'inputRejected'; e.issues names the offending key
    }
}
```

A throwing parse reports every violation it found rather than only the first: it raises one general `ParseError` (`inputRejected`) whose [`error.issues`](/guide/errors#issue-traces) carries them all.

```typescript
try {
    parser.parse({ fields: ['secret'], filters: { nope: 'x' } }, { schema: 'user' });
} catch (e) {
    if (isParseError(e)) {
        e.issues; // both violations, in the order the parse hit them
    }
}
```

Each parameter has its own error class (`FieldsParseError`, `FiltersParseError`, `PaginationParseError`, `RelationsParseError`, `SortsParseError`), all extending `ParseError`: a single-parameter parse (`parseFilters`, `parseSorts`, ...) raises its parameter's class, a whole-query parse the general `ParseError`. The codes, the issue trace and an HTTP-mapping guide live in [Error Handling](/guide/errors).

`throwOnFailure` can also be set per parse call, overriding the schema setting, exactly like [`strict`](#strict-mode). The override reaches the whole-query `parse()`/`parseAsync()`, `URLCodec.decode()`/`decodeAsync()`, and is inherited into relation recursion:

```typescript
parser.parse(input, { schema: 'user', throwOnFailure: true });
codec.decode(queryString, { schema: 'user', throwOnFailure: true });
```

## Next steps

- [Queries over the Wire](/guide/wire): where schemas meet incoming requests.
- [Query Parameters](/guide/fields): per-parameter schema options in context.
- [Error Handling](/guide/errors): the full error hierarchy and codes.
