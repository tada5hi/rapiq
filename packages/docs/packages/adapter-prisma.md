# @rapiq/adapter-prisma

Serializes a parsed [`Query`](/guide/query-ast) into a **Prisma argument object**: filters become `where`, fields become `select`, relations become `include`, sorts become `orderBy` and pagination becomes `take`/`skip`.

```sh
npm install @rapiq/core @rapiq/adapter-memory @rapiq/adapter-prisma
```

`@rapiq/adapter-memory` is a required peer: the runners apply [field conditions](/guide/fields#row-scoped-fields) with it.

Unlike the TypeORM adapter there is nothing to mutate: the adapter is a pure serializer that returns a plain object. `@prisma/client` is neither a runtime nor a peer dependency of this package. It is a devDependency only, because the test suite runs the emitted arguments through a real engine.

## Usage

```typescript
import { PrismaAdapter, defineMetadata } from '@rapiq/adapter-prisma';

const adapter = new PrismaAdapter({
    model: prisma.user,
    // the model facts; hand-written on prisma 7 (see Model metadata)
    metadata: defineMetadata(datamodel, 'User'),
});

const [users, total] = await adapter.findManyAndCount(query);
```

A model delegate binds the model name, the active provider and the runners; `metadata` supplies the model facts the serializer needs (see [Model metadata](#model-metadata) for the shape and why). On Prisma 6 classic builds the datamodel can also be read off the client, so the delegate alone suffices there; Prisma 7 prunes the runtime datamodel, which is why the example passes it explicitly. See [running the query](#running-the-query) for what the runners do.

For a call of your own, `execute(query)` returns the serialized arguments, the applied pagination and `complete`:

```typescript
const output = adapter.execute(query);

const users = await prisma.user.findMany(output.args);

// a check of your own reads the rows here
await output.complete(users);
```

`complete(users)` is the step the runners take after their fetch, in place: it mounts the keys of the [key resolvers](#key-resolvers), hides what the field conditions deny and removes the keys selected for the server alone, then resolves; respond with the rows themselves. The output's `hydrate`, which mounts the keys alone, is deprecated in favor of `complete`.

`pagination` echoes the limit/offset actually applied, e.g. for a response `meta` block (the runners leave it to `query.pagination`, which holds the same values).

Bind your generated argument type so the call site stays type-checked:

```typescript
const adapter = new PrismaAdapter<Prisma.UserFindManyArgs>({ /* … */ });
```

Because the adapter produces a value instead of writing into a builder, it is **stateless**: construct one instance per model and share it across requests. To combine several queries, compose them *before* serializing with [`mergeQueries`](/guide/merging-queries) or `query.filters.and(...)`; the adapter deliberately has no accumulation API.

## Running the query

A model-bound adapter runs what it serializes, the counterpart of the typeorm adapter running on its bound query builder:

```typescript
const rows = await adapter.findMany(query);
const [page, total] = await adapter.findManyAndCount(query);
const count = await adapter.count(query);
```

`findMany` passes the arguments to the model's `findMany`, mounts the keys of the [key resolvers](#key-resolvers) onto the rows, then hides the values a [field condition](/guide/schemas#condition-verdicts) denies and the keys the name suffix condition of a [whole-prefix read](/guide/fields#wildcards) denies, through `redactFieldConditions` of [@rapiq/adapter-memory](/packages/adapter-memory), in place. The runners return what the fieldset selects: a column or relation selected only because a condition reads it is removed after the pass, also one a key load requires (the load then leaves it for the pass). They return the rows the model returned, finished by the `complete()` of the serialized output. A failing read or mount of a key load rejects the call; a second call reads again.

`count` sees the query's filters (and any baseline `where`) but never the page window: the pre-pagination total a response meta block reports. `findManyAndCount` serializes once and runs both calls one after the other (prisma advises against parallel queries inside an interactive transaction); they are two statements, so bind the adapter to the model of an interactive transaction (`tx.user`) when the page and the total must come from one snapshot. On an adapter constructed with explicit `{ provider, metadata }` the runners reject with a typed error, since there is nothing to run against; `execute()` stays the pure serializer either way.

::: warning
After `execute()` and a `findMany(args)` of your own, finish the rows with `await output.complete(rows)`, or the values the field conditions hide ship unredacted, an internal [required column](/guide/fields#required-columns) included. Until then the rows hold every required column: the place for a per-row check that reads an internal one.
:::

## Merging arguments

Prisma ships no per-call args composition (`$extends` intercepts every call globally), so the merge rules the adapter applies to its `base` option are exported as a standalone helper:

```typescript
import { mergeArgs } from '@rapiq/adapter-prisma';

const args = mergeArgs(baseline, produced);
```

`where` conditions are conjoined (`AND`), an overriding `include` joins a baseline `select` instead of replacing it (a caller-owned projection is never widened), `orderBy`/`take`/`skip` follow the override, and unknown keys (`cursor`, `distinct`, ...) pass through. The adapter's `execute(query, { base })` is this merge applied to what the query produced, with one exception: an unsatisfiable condition (e.g. `in([])`) keeps its root-level `{ OR: [] }` form beside the baseline instead of being conjoined, because prisma strips empty groups below the root.

## Model metadata

The adapter needs four facts about your model that a `Query` cannot carry, and each one changes what a *valid* Prisma filter looks like:

| fact | what it decides |
|---|---|
| is the path a relation? | Prisma rejects `not: null` on a relation: absence is a presence test |
| is that relation to-many? | `some`/`none` versus `is`; the wrong one is a validation error |
| can the column hold `null`? | a null comparison on a required column is a validation error |
| does it hold strings? | `mode: 'insensitive'` exists only on string filters |

Guessing any of them produces a runtime validation error rather than graceful degradation, so the adapter refuses to run without them.

A fifth question, `isDate`, is **optional**: where it answers, a [date operand](/guide/filters#date-values) is bound as a `Date` and an unreadable one is refused; where it does not, operands pass through as they arrived, which is what the adapter did before the question existed. `defineMetadata` answers it for every `DateTime` field, so a hand-written `IMetadata` implementation keeps working unchanged. The optional `isNativeJson` answers `true` for a `Json` field with the native type `@db.Json`: on postgres (`json`, which has no ordering operator, unlike the default `jsonb`) an ordering filter on one is refused (`featureUnsupported('filters:comparison')`, a 400) instead of the database error prisma answers it with; mysql's native JSON orders, so nothing is refused there (the provider preset's `jsonNativeOrdering`). The optional `isJson` (`defineMetadata` answers it for every `Json` field) shapes the other filters on a `Json` field: prisma has no `in`/`notIn` there, so membership renders as an `OR` of `equals` (`nin` as an `AND` of `not`), and prisma reads a database null there only as `Prisma.DbNull`, which this package cannot import (it never depends on prisma). A filter that has to test for a database null on a nullable `Json` field is therefore refused with the same `filters:comparison` 400: a null check (`eq`/`ne` null, `exists`), a `null` member of a membership list, and the null arm of a negated comparison (`ne`, `nin`), which the null-inclusive complement needs. On a required `Json` field no null can exist, so the null check is decided without prisma, a `null` member is dropped and `ne`/`nin` need no null arm. On Prisma 6 classic builds the client-bound form above derives all of it; on Prisma 7 the runtime datamodel no longer carries cardinality or nullability, so the binding takes `metadata` alongside the delegate. The fully explicit form takes the same facts by hand:

Two further questions, `getModel(path?)` (the model a relation path reaches, the root model without one) and `hasField(model, name)`, are only read by [key resolvers](#key-resolvers), which require both: an adapter with `keyResolvers` and a metadata lacking either is refused when it is constructed (`featureUnsupported('key-resolver:metadata')`). `defineMetadata` answers both, and the optional `getPrimaryKey(model)` (a field marked `isId`, or the fields of a compound `@@id`, as the datamodel declares them): a level the fieldset narrows to the keys of a custom resolver whose loads select no field of it selects that primary key.

```typescript
import { PrismaAdapter, defineMetadata } from '@rapiq/adapter-prisma';

// hand-written, so it works on every Prisma version
export const datamodel = {
    models: [
        {
            name: 'User',
            fields: [
                { name: 'id', kind: 'scalar', type: 'Int', isList: false, isRequired: true },
                { name: 'name', kind: 'scalar', type: 'String', isList: false, isRequired: true },
                { name: 'email', kind: 'scalar', type: 'String', isList: false, isRequired: true },
                { name: 'created_at', kind: 'scalar', type: 'DateTime', isList: false, isRequired: true },
                { name: 'realm', kind: 'object', type: 'Realm', isList: false, isRequired: false },
            ],
        },
        {
            name: 'Realm',
            fields: [
                { name: 'id', kind: 'scalar', type: 'Int', isList: false, isRequired: true },
                { name: 'name', kind: 'scalar', type: 'String', isList: false, isRequired: true },
            ],
        },
    ],
};

const adapter = new PrismaAdapter({
    provider: 'postgresql',
    metadata: defineMetadata(datamodel, 'User'),
});
```

On Prisma 6 classic builds `defineMetadata(Prisma.dmmf.datamodel, 'User')` derives the same facts; on Prisma 7 that input is pruned and rejected typed.

Between the two sit `{ client: prisma, model: 'User' }` and per-option overrides (`provider`, `metadata`) on the client-bound shape.

::: warning
The client-bound form reads `_activeProvider`, the delegate's `$name`/`$parent` backrefs and, on Prisma 6 classic builds, `_runtimeDataModel`: private but long-stable client internals (Prisma has no public reflection API, [prisma#19392](https://github.com/prisma/prisma/issues/19392)). The engine-backed test suite pins them against real generated clients, and every read fails typed rather than guessing. The explicit form is the private-API-free path. When a client exposes the public `$datamodel`/`$provider` reflection surface proposed there ([prisma#29792](https://github.com/prisma/prisma/pull/29792)), the adapter prefers it over the private reads.
:::

::: tip
Prisma 7 prunes every runtime datamodel to names and kinds (`Prisma.dmmf` included), as the v6 edge/wasm builds and the new `prisma-client` generator already did; the adapter rejects pruned input typed. `defineMetadata` accepts any object of the shape `{ models: [{ name, fields: [{ name, kind, isList, isRequired, type }] }] }`, so a hand-written datamodel works everywhere, on every Prisma version.
:::

## Parameter mapping

| Query parameter | Prisma argument |
|---|---|
| `filters`    | `where` |
| `fields`     | `select` |
| `relations`  | `include` (nested `select` when fields are picked) |
| `sorts`      | `orderBy` (array of single-key objects, order preserved) |
| `pagination` | `take` / `skip` |

Prisma rejects `select` and `include` on the same level, so the adapter emits exactly one of them per level: a level that picks fields is projected sparsely with `select`, a level that only widens with relations uses `include`. An explicitly included relation without direct picks is hydrated whole; a per-relation fieldset (direct `relation.field` picks) narrows the include to exactly those columns, matching the projection contract of [@rapiq/adapter-memory](/packages/adapter-memory) ([#847](https://github.com/tada5hi/rapiq/issues/847)). Picks belonging to a deeper relation never narrow the traversed prefix.

Every column a [field condition](/guide/schemas#condition-verdicts) reads is force-projected into the `select` (the conditions themselves are applied post-fetch by `complete()`, through `@rapiq/adapter-memory`'s `redactFieldConditions`, exactly as with the SQL backends). Those operand entries never narrow an include: behind a pick-free whole relation the hydration covers them anyway.

```typescript
// fields: ['id', 'realm.name']
{ select: { id: true, realm: { select: { name: true } } } }

// fields: ['id'], relations: ['realm']
{ select: { id: true, realm: true } }

// relations: ['items', 'items.realm']
{ include: { items: { include: { realm: true } } } }
```

## Schema derivation

The datamodel can also supply the *shape* of your schemas, the same staging as [@rapiq/adapter-typeorm](/packages/adapter-typeorm)'s entity derivation: the schema name, the relation allow-list and the `schemaMapping` used for relation traversal are derived, while authorization stays explicit. A derived schema without per-parameter options allows nothing.

```typescript
import { defineSchemaRegistryWithDatamodel } from '@rapiq/adapter-prisma';

const registry = defineSchemaRegistryWithDatamodel(datamodel, {
    schemas: {
        user: {
            fields: { allowed: 'inherit' },       // the model's field names
            filters: { allowed: ['id', 'name'] }, // authorization stays yours
        },
    },
});
```

One schema per model is registered under the lower-camel model name; hand-written schemas already in the registry take precedence. `defineSchemaWithModel(datamodel, 'User', options)` derives a single schema, and the `'inherit'` sentinel expands to the model's scalar and enum field names.

To catch schema/model drift (a renamed field, a stale allow-list entry) at boot time instead of as a dead entry:

```typescript
import { assertSchemaMatchesModel } from '@rapiq/adapter-prisma';

assertSchemaMatchesModel(schema, datamodel, 'User');
// throws SchemaModelMismatchError carrying EVERY offending key
```

A `filters.arrays` entry that is a relation field or no field of the model is reported as `<schema>.filters.arrays:<name>`.

### Field types {#field-types}

`types: 'inherit'` on `defineSchemaWithModel()` and `defineSchemaRegistryWithDatamodel()` derives the [field types](/guide/schemas#field-types) from the model: `String` to `string` (`{ type: 'string', format: 'uuid' }` with a visible `@db.Uuid` native type), `Int` to `integer`, `BigInt` to `bigint` (also with the unsigned `@db.UnsignedBigInt`: a `bigint` holds the signed 64-bit range, so a value above 2^63 - 1 there is refused with a 400 rather than rounded), `Float` to `number`, `Boolean` to `boolean`, `DateTime` to `date` (a `Date` operand; `{ type: 'string', format: 'date' }` with a visible `@db.Date` native type), `Json` to `json`, and an enum field to `{ type: 'string', enum: [...] }` when the datamodel carries the enum's values. `Decimal`, `Bytes` and scalar lists are omitted and stay untyped. An explicit `types` map is used as given, and a `filters.arrays` entry keeps only a `json` type.

`assertSchemaMatchesModel` checks declared types against the model: a type must narrow the field's type (`integer` on a `Float` or a `BigInt`, `{ type: 'string', format: 'uuid' }` on a `String`, `{ type: 'string', format: 'date-time' }` on a `DateTime`, `json` on a `String` array entry), else (`date` on a `String`, say) it throws a `SchemaError` (`SCHEMA_FIELD_TYPE_MISMATCH`) listing every mismatch in its `mismatches`.

## Preserving an application-owned predicate

Rapiq filters **narrow** a query, they never replace it. Hand the adapter a baseline argument object and the client's conditions are conjoined with your tenant or authorization scope:

```typescript
const { args } = adapter.execute(query, {
    base: { where: { realm_id: realmId } },
});

// where: { AND: [ { realm_id: … }, { …client filters } ] }
```

Baseline keys the query does not produce (`take`, `orderBy`, …) survive untouched: the same preservation contract [@rapiq/adapter-typeorm](/packages/adapter-typeorm) applies to a query builder.

## Negation

rapiq's negated operators (`ne`, `nin`, `notContains`, …) and `not(...)` groups are the **exact null-inclusive complement** of their positive twin: they match precisely the records the positive form does not. Prisma's `not` and `NOT` instead follow three-valued SQL logic and silently drop rows whose column is `NULL`.

The adapter therefore never delegates negation to Prisma. It pushes negation down to the leaves (De Morgan) and renders each complement itself:

```typescript
// ne('address', 'Mordor')
{ OR: [ { address: { not: 'Mordor' } }, { address: null } ] }

// ne('realm.name', 'master'): realm is an optional to-one relation
{ OR: [
    { realm: { is: { name: { not: 'master' } } } },
    { NOT: { realm: { is: {} } } },      // …or there is no realm at all
] }
```

The result set is identical to `@rapiq/adapter-sql`, `@rapiq/adapter-typeorm` and `@rapiq/adapter-memory`; the complement law is pinned by a cross-backend test suite. When metadata proves a column non-nullable the null arm is dropped, because no null can exist there.

A **to-many** path quantifies existentially, for the negated form too: the SQL backends evaluate the condition once per joined row, so a record with one matching and one non-matching element satisfies both a condition and its negation:

```typescript
// ne('items.title', 'book'): items is to-many
{ OR: [
    { items: { some: { title: { not: 'book' } } } },
    { items: { none: {} } },             // an empty collection is one null row
] }
```

**Same-element binding holds.** Two conditions on one to-many path (`filter[items.title]` and `filter[items.color]`) bind to the *same* joined row in the SQL backends, so the adapter factors them into a single `some` scope instead of emitting independent existentials:

```typescript
// and(eq('items.title', 'book'), eq('items.color', 'red'))
{ items: { some: { AND: [
    { title: { equals: 'book' } },
    { color: { equals: 'red' } },
] } } }
```

A record whose elements satisfy the two conditions only separately does not match, on any backend. Trees mixing root and relation conditions are expanded distributively first, so the guarantee also covers nested expression-dialect input. [`elemMatch`](/guide/filters#nested-fields) remains the explicit same-element construct.

## Case sensitivity

String comparison is [case-insensitive by default](/guide/filters#case-sensitivity) across all rapiq backends. Prisma expresses that with `mode: 'insensitive'`, which only some connectors accept, so the adapter takes a provider:

```typescript
new PrismaAdapter({ provider: 'mysql', metadata: defineMetadata(datamodel, 'User') });
```

| provider | behavior |
|---|---|
| `postgresql`, `cockroachdb`, `mongodb` | `mode: 'insensitive'` is emitted |
| `mysql`, `sqlserver` | nothing emitted: the default `*_ci` collation already compares case-insensitively |
| `sqlite` | nothing emitted: `contains`/`startsWith`/`endsWith` are ASCII-case-insensitive, `equals`/`in` are **not** |

`provider` is required, and an unrecognized name throws rather than falling back: emitting `mode` on a connector without support is a Prisma validation error on *every* case-insensitive filter, which is too sharp an edge to guess at.

Two narrowing rules apply on top. A non-string column never folds. And an **equality** whose value contains `%` or `_` compares case-sensitively instead, because Prisma lowers an insensitive `equals` to `ILIKE` with the operand passed through verbatim ([#20318](https://github.com/prisma/prisma/issues/20318), [#10810](https://github.com/prisma/prisma/issues/10810)): measured on Postgres 18:

```typescript
{ address: { equals: 'a_b', mode: 'insensitive' } }  // also matches 'axb', 'a%b'
{ address: { equals: 'a%b', mode: 'insensitive' } }  // matches everything
```

Matching too little is the safer failure, so those values keep the exact comparison. The rule is scoped to equality on purpose: `in`/`notIn` are never lowered to `ILIKE` and stay case-insensitive, while `contains`/`startsWith`/`endsWith` are `LIKE`-based with *or without* `mode`: that is Prisma's own behaviour, not something this adapter introduces.

Opt individual fields out through the schema:

```typescript
defineSchema<User>({
    filters: { allowed: ['id', 'token'], caseSensitive: ['token'] },
});
```

The opt-out covers the equality family **and** the anchored operators: on `postgresql`, `startsWith('name', 'foo')` emits `{ name: { startsWith: 'foo', mode: 'insensitive' } }` by default and `{ name: { startsWith: 'foo' } }` for an opted-out field.

The declaration is not consumed automatically: the receiving side forwards it to the adapter, mirroring the [shared contract](/guide/filters#case-sensitivity). The adapter takes `caseSensitive` as a top-level constructor option (a field list, or `true` to opt every field out), and `execute` accepts it as a per-call override:

```typescript
const adapter = new PrismaAdapter({
    provider: 'postgresql',
    metadata,
    caseSensitive: schema.filters.caseSensitive,
});

// per call, overriding the constructor value:
adapter.execute(query, { caseSensitive: true });
```

## Literal anchored matching

`contains`, `startsWith`, `endsWith` and their negations treat the operand literally. The provider preset escapes it before Prisma adds its anchors:

| Provider | Operand handling |
|---|---|
| PostgreSQL, CockroachDB, MySQL | Backslash-escapes `%`, `_` and backslash itself |
| SQL Server | Uses bracket literals for `%`, `_` and `[` |
| MongoDB | Escapes regex metacharacters; `%` and `_` remain literal |
| SQLite | Rejects `%` and `_` with `AdapterError` (`FEATURE_UNSUPPORTED`, feature `filters:match-literal`); other characters remain literal |

SQLite's `LIKE` has no default escape character, and Prisma's filter object cannot add an `ESCAPE` clause. Refusing those operands prevents a literal search from silently widening. Escaping applies with or without `caseSensitive`, including negation and relation filters.

Custom `ProviderOptions` may supply `escapeMatch(input)` to encode a literal operand without anchors. Without it, operands containing SQL wildcards or regex metacharacters fail typed. Prefer extending an exported `PROVIDERS` preset so its escaping survives a case-mode override.

The MySQL preset requires backslash escaping in `LIKE` (the default SQL mode). If your connection enables `NO_BACKSLASH_ESCAPES`, override `escapeMatch` with `PROVIDERS.sqlite.escapeMatch` to refuse wildcard operands and keep backslashes literal. The serializer cannot inspect connection SQL modes.

## Key resolvers {#key-resolvers}

A key that is no field of the model, such as a user's `locale` stored as a row of a `UserSetting` model, or every key below a [wildcard](/guide/schemas#wildcards) entry `'attributes.*'` stored as `(name, value)` rows, is served by a [key resolver](/guide/key-resolvers), registered by schema name (`defineKeyResolvers()`) and passed as `keyResolvers` (to the adapter, or to one read, added after the adapter's), next to the generic resolvers (`defineComputedKey()`, `defineRemoteKey()`), which a schema may also declare itself (`defineSchema({ keyResolvers })`, passed through by `defineSchemaWithModel()`); a remote key reads by `id` unless it names a `reference`. `keyRelationResolver()` serves keys from the rows of a to-many relation of a model:

```typescript
import { defineKeyResolvers, eq } from '@rapiq/core';
import { PrismaAdapter, defineMetadata, keyRelationResolver } from '@rapiq/adapter-prisma';

const adapter = new PrismaAdapter({
    model: prisma.user,
    metadata: defineMetadata(datamodel, 'User'),
    schema: 'user',
    registry,
    // the keys of every user record a query reaches
    keyResolvers: defineKeyResolvers({
        user: [
            keyRelationResolver({
                relation: 'settings',             // User.settings: UserSetting[]
                keys: ['locale', 'colorMode'],    // flat names
                condition: eq('kind', 'ui'),      // condition every row satisfies
            }),
            keyRelationResolver({
                relation: 'attributeRows',
                prefix: 'attributes',             // every key below attributes.*
            }),
        ],
    }),
});

// loads and mounts the served keys of the page
const users = await adapter.findMany(query);
```

After an `execute()` of your own, `complete(users)` of its output mounts them on the rows `findMany(args)` returned.

| Option | Meaning |
|---|---|
| `relation` | The to-many relation of the records holding the rows. |
| `keys` / `prefix` | Exactly one: the flat names served (a requested name without a row mounts `null`), or the wildcard prefix whose keys are served as a map (`attributes.app.theme` is the key `app.theme`; a key without a row is absent, a record without rows gets `{}`). Anything else is refused when the resolver is created (`key-value:keys-or-prefix`, `key-value:key`, `key-value:prefix`). |
| `keyField`, `valueField` | Fields of the rows holding the stored name (default `name`) and value (default `value`). |
| `filterField` | The field of the rows a filter compares an operand with; default the value field. Loads, and the null check of a filter, keep reading the value field. A row whose value is null never matches an operand. |
| `condition` | A condition every row satisfies, its fields fields of the rows, compared case-sensitively; rows outside it are invisible. |
| `decode` / `encode` | The mounted value of a row (default: the value field), and the form of a filter operand `filterField` holds (`{ value, condition?, fold? }` or a list of them, or-ed (a row matching any form matches the operand; an empty list refuses it), `undefined` refusing it with `keyValueInvalid`; default: a string as it is, a finite number, a bigint or a boolean as its string form; `fold: false` compares the operand without a case fold (a case-insensitive collation, the MySQL and MSSQL default, still compares case-insensitively)). |

The keys are served on every record of the schema the resolver is registered under a query reaches: the root and each relation path whose records have that schema (read from the adapter's `schema` and `registry` options, see [where the schema of a path comes from](/guide/key-resolvers#where-the-schema-of-a-path-comes-from)). Two key relation resolvers of one schema serving one name are refused when the adapter is constructed (`key-value:overlap`), a generic resolver serving a name another one serves with `key-resolver:overlap`; two reading one relation are refused with `key-value:relation-shared`, since a level selects a relation once. A name or a prefix the model at a key's path has a field of (`hasField(model, name)`, the model from `getModel(path)`) is refused when the key is read, or when the records are read without a fieldset (`key-resolver:overlap`).

A filter on a served key renders as a relation filter on the rows of the record the key belongs to, the row conditions joined by `AND` (`eq('locale', 'de')` is `settings: { some: { AND: [{ name: 'locale' }, { value: { equals: 'de', mode: 'insensitive' } }] } }`, the resolver's `condition` leading the `AND` when it has one), behind the to-one hops to it and inside the `some` of a to-many relation together with the other conditions on the same element. Supported are `eq`, `ne`, `in`, `nin`, `null` and `not-null`; `not()` renders as `none`, the exact complement, and `null` matches a record without the row and one whose row holds `null`. The value comparison follows the [case policy](#case-sensitivity). Every other operator is refused with `operatorUnsupported`, a claimed key inside an `elemMatch` interior with `featureUnsupported('filters:key-resolver-elem-match')` and a filter on the prefix itself with `filters:key-resolver-prefix`, both with an issue trace at the key (a 400).

A requested key adds the relation of rows to the selection, restricted to the requested names (`where: { name: { in: [...] } }`), by the [rules every adapter shares](/guide/key-resolvers#what-a-record-read-loads); a claimed key narrows its level like a picked field. `complete(records)` mounts the values onto the records `findMany(args)` returned, in place, and removes the relation of rows again once every load has mounted; a record it hydrated before is left alone, so a second call mounts nothing twice. A call overlapping one in progress waits for it, and a call failing (a custom resolver's mount throwing or rejecting) removes the relations of rows and the fields selected only for the loads from its records as well and leaves them for the next one, which puts both back. A named read mounts only the exact requested names, so a case variant a case-insensitive database returns for the `in` is not mounted. A whole-prefix read reads every row of the relation: neither its excluded names nor its [name suffix condition](/guide/fields#wildcards) narrow the selection, since a negation under a case-insensitive collation would drop a case variant (`APP.secret` for `not(startsWith($this, 'app.'))`). the mount subtracts the excluded names, and the post-fetch pass hides the keys the condition fails; `complete` and the runners run both.

The relation of rows belongs to the load: a query that selects it itself (an include of it, a field below it, or a field condition reading it) or a `base` that selects it at the level of a load (`select` or `include`) is refused with `featureUnsupported('key-value:relation-selected')`, since the load would replace that selection and the mount remove it. The refusal of an include or a field the request named carries an issue trace at it (a 400); a field condition's and the `base`'s are the server's own (a 500). A `base` selecting the relation where no load reads it is left alone.

A [custom resolver](/guide/key-resolvers#the-low-level-seam) implements `PrismaKeyResolver` (with `PrismaKeyContext`, `PrismaKeyFragment`, `PrismaKeyLoad` and `PrismaKeyLoaded`). A load selects a `relation` of rows (its `rows` reach the mount with `recordOf(row)`, the record each was read off), reads its rows through `fetch(referenceIds)` for the references of its records (a remote source; its `rows` reach the mount with `referenceOf(record)`, the `KeyLoaded` shape of the other adapters; never called without references; a load reading both is refused with `key-load:read`), or reads none, and names the fields of its level the mount reads in `requires` (the fields of a computed key): a level the fieldset narrows selects them and the `reference` fields, and the mount drops them again, unless the fieldset or the `base` selects them; a root the `base` narrows (`select` or `omit`) without a fieldset gains them likewise. A level the fieldset narrows to keys whose loads select no field of it (a constant, say) selects its primary key (`getPrimaryKey`), dropped again by the mount, since prisma refuses an empty `select` and reads every field of a root without one; a metadata naming no primary key refuses the level (`featureUnsupported('key-load:primary-key')`). `complete` runs the loads one after the other, each reading for the references its records carry once the earlier loads mounted, and is asynchronous when a `fetch` or a mount answers a Promise. `condition` answers a condition on the key's records, planned before the filter like any other (a field crossing a to-many relation of the metadata is refused with `filters:key-resolver-condition`), `filter` a fragment, a `where` or a boolean (anything else is refused with `filters:key-resolver-fragment`); a resolver with neither `condition` nor `filter` serves keys no filter reads (`filters:key-resolver`, a 400). A resolver claiming a field of the model of its records (`hasField`) is refused when the key is read (`key-resolver:overlap`).

A claimed key is refused as a sort (`featureUnsupported('sorts:key-resolver')`) and as an include (`relations:key-resolver`: a prefix is no relation, read it with `fields=+attributes`, see the [migration note](/guide/relations#key-value-relations)), each with an issue trace at the key the request named (a 400), and as an operand of a field condition (`fields:condition-key-resolver`, without a trace: the condition is the server's own, so the refusal is a 500). `assertSchemaMatchesModel(schema, datamodel, model, { keyResolvers })` accepts the names and wildcard entries the resolvers the schema declares and those registered under its name serve (a wildcard entry must name a scalar field or the prefix of one of them); a served name in `sorts` is a mismatch.

## Limitations

Operators without a Prisma equivalent raise a typed `AdapterError` (`FEATURE_UNSUPPORTED`) instead of being approximated:

- `regex`: no connector exposes a regular-expression filter
- `mod`: no modulo filter
- `size`: no array-length filter
- the `$this` element marker: the element itself is not addressable
- **sorting by a to-many relation path**: not expressible in Prisma (only `_count` is). The adapter checks `metadata.isToMany(...)` for every relation segment along a dotted sort name and raises `featureUnsupported('sorts:relation')` before building `orderBy`, instead of emitting the sort as written and letting Prisma reject it with a non-rapiq error; ordering by a to-one relation path is unaffected. This matches the typed refusal [@rapiq/adapter-drizzle](/packages/adapter-drizzle) throws for every relation-path sort.
- **groups and aggregates**: `execute`, `findMany`, `findManyAndCount` and `count` refuse a [grouped query](/guide/grouping) with `featureUnsupported('groups')`. Prisma's `groupBy` cannot bucket a date column; run grouped reads through [@rapiq/adapter-sql](/packages/adapter-sql#grouped-queries) or [@rapiq/adapter-typeorm](/packages/adapter-typeorm#grouped-queries).

One further deviation is worth knowing:

- **`elemMatch` targets a to-many relation.** Applying it to a to-one relation emits `some`, which Prisma rejects.
- **SQLite compares case-sensitively.** It has no `mode: 'insensitive'` and its `=` is case-sensitive, so the case-insensitive default does not hold there. `contains`/`startsWith`/`endsWith` are ASCII-case-insensitive via `LIKE`. Column-level `COLLATE NOCASE` is the fix. This is measured by the engine suite, not assumed.

## Verification

`npm run test:db` runs the whole parity matrix through a real Prisma client: against SQLite by default, and against PostgreSQL when `DB_TYPE=postgres` names a live server (CI runs both). Every condition is executed three ways: through the engine, through [@rapiq/adapter-memory](/packages/adapter-memory), and through an in-test evaluator, and all three must select the same records. The connector-specific claims on this page (the case contract, the wildcard behaviour) are measurements from that suite rather than assumptions.

A note on `exists()`: it asks whether a *value is present*, so on a to-many relation it is always true: a collection is possibly empty, never absent. That matches [@rapiq/adapter-memory](/packages/adapter-memory); "has no elements" is a different question that `exists` does not ask.

## Documentation

- [Filters](/guide/filters): operator reference and case semantics
- [Executing Queries](/guide/executing-queries): the adapter surface shared by all backends
