# @rapiq/adapter-drizzle

Serializes a parsed [`Query`](/guide/query-ast) into a **Drizzle relational query config**: filters become `where`, fields become `columns`, relations become `with`, sorts become `orderBy` and pagination becomes `limit`/`offset`.

```sh
npm install @rapiq/core @rapiq/adapter-memory @rapiq/adapter-drizzle
```

`@rapiq/adapter-memory` is a required peer: the runners apply [field conditions](/guide/fields#row-scoped-fields) with it.

The adapter targets the object-based relational queries v2 API of **drizzle-orm v1**. Like the Prisma adapter there is nothing to mutate: it is a pure serializer that returns a plain object. `drizzle-orm` is neither a runtime nor a peer dependency of this package; it is a devDependency only, because the test suite runs the emitted configs through a real engine.

## Usage

```typescript
import { DrizzleAdapter, defineMetadata } from '@rapiq/adapter-drizzle';

const adapter = new DrizzleAdapter({
    provider: 'pg',
    metadata: defineMetadata(datamodel, 'users'),
    model: db.query.users,
});

const [users, total] = await adapter.findManyAndCount(query);
```

`provider` names the dialect the config will execute against (see [Case sensitivity](#case-sensitivity)); `metadata` supplies the table facts the serializer needs (see [Table metadata](#table-metadata)); `model`, the relational query of the table (the counterpart of the prisma adapter's model delegate), binds the runners (see [Running the query](#running-the-query)).

For a call of your own, `execute(query)` returns the config, the applied pagination and `complete`, and needs no `model` binding:

```typescript
const output = adapter.execute(query);

const users = await db.query.users.findMany(output.config);

// a check of your own reads the records here
await output.complete(users);
```

`complete(users)` is the step the runners take after their fetch, in place: it mounts the keys of the [key resolvers](#key-resolvers), hides what the field conditions deny and removes the keys selected for the server alone, then resolves; respond with the records themselves. The output's `hydrate`, which mounts the keys alone, is deprecated in favor of `complete`.

`pagination` echoes the limit/offset actually applied, e.g. for a response `meta` block (with the runners, `query.pagination` holds the same values).

Because the adapter produces a value instead of writing into a builder, it is **stateless**: construct one instance per table and share it across requests. To combine several queries, compose them *before* serializing with [`mergeQueries`](/guide/merging-queries) or `query.filters.and(...)`; the adapter deliberately has no accumulation API. `buildDrizzleConfig(query, options)` is the one-shot convenience form.

## Running the query

An adapter bound to a table query runs what it serializes:

```typescript
const rows = await adapter.findMany(query);
const [page, total] = await adapter.findManyAndCount(query);
```

`findMany` passes the config to `findMany` of the bound table query, mounts the keys of the [key resolvers](#key-resolvers) onto the records, then hides the values a [field condition](/guide/schemas#condition-verdicts) denies and the keys the name suffix condition of a [whole-prefix read](/guide/fields#wildcards) denies, through `redactFieldConditions` of [@rapiq/adapter-memory](/packages/adapter-memory), in place. The runners return what the fieldset selects: a column or relation selected only because a condition reads it is removed after the pass, also one a key load requires (the load then leaves it for the pass). They return the records the table query returned, finished by the `complete()` of the serialized output. A failing read or mount of a key load rejects the call; a second call reads again.

The relational queries have no count, so `findManyAndCount` counts with a second `findMany` of the same `where` (the baseline's included) that selects no column and a single `count(*)` extra, built with the `sql` tag drizzle passes to an extra; one row comes back however many records match, and the package still imports nothing from drizzle. The total ignores the page window and, for an [unsatisfiable filter](#parameter-mapping), is 0 without a query. The two calls are separate statements: bind the adapter to a transaction's `tx.query.users` when the page and the total must come from one snapshot.

The binding is typed structurally (`DrizzleTableQuery`: an object with `findMany`). An adapter constructed without it rejects the runners with a typed `AdapterError` (`FEATURE_UNSUPPORTED`); `execute()` works either way.

::: warning
After `execute()` and a `findMany(config)` of your own, finish the records with `await output.complete(records)`, or the values the field conditions hide ship unredacted, an internal [required column](/guide/fields#required-columns) included. Until then the records hold every required column: the place for a per-row check that reads an internal one.
:::

## Table metadata

The adapter needs four facts about your tables that a `Query` cannot carry, and each one changes what a *correct* drizzle filter looks like:

| fact | what it decides |
|---|---|
| is the path a relation? | a relation takes a nested filter object or a presence test, never a column operator |
| is that relation to-many? | the shape of the empty-collection arm of a complement |
| can the column hold `null`? | whether a complement carries its `isNull` arm |
| does it hold strings? | only string columns fold case through `ilike` |

Guessing any of them produces a wrong result set rather than graceful degradation, so the adapter refuses to run without them.

A fifth question, `isDate`, is **optional**: where it answers, a [date operand](/guide/filters#date-values) is bound as a `Date` and an unreadable one is refused; where it does not, operands pass through as they arrived, which is what the adapter did before the question existed. `defineMetadata` answers it for every column whose `dataType` is `date` or drizzle 1.0's `object date` (a string-mode `string date`/`string timestamp` column takes the wire string as it is), and `isString` only for plain text (`string`, not `string uuid` or `string enum`), so a hand-written `IMetadata` implementation keeps working unchanged. The optional `isComparable` answers `false` for a postgres `json` column, whose `dataType` (`'object json'`) is the one of `jsonb` too: `defineMetadata` reads it from a column's `columnType` (`'PgJson'`, a drizzle column's own `columnType`), and an equality, ordering or membership filter on that column is refused (`featureUnsupported('filters:comparison')`, a 400; postgres has no such operator for `json`), a null check still works. The datamodel is a plain object in drizzle's own vocabulary (`dataType` as on a drizzle column, relations keyed the way `defineRelations` keys them); a bare string is shorthand for `{ dataType }`:

```typescript
const metadata = defineMetadata({
    users: {
        columns: {
            id: { dataType: 'number', nullable: false },
            name: 'string',
            address: { dataType: 'string', nullable: true },
            created_at: { dataType: 'date', nullable: false },
        },
        relations: {
            items: { target: 'items', many: true },
            realm: { target: 'realms', many: false },
        },
    },
    items: { /* ... */ },
    realms: { /* ... */ },
}, 'users');
```

An undeclared fact is treated as unknown, never guessed: an unknown nullability keeps the complement's null arm (semantically safe either way), an unknown data type keeps the case fold and binds date operands unchanged.

Two further questions, `getTable(path?)` (the table a relation path reaches, the root table without one) and `hasField(table, name)`, are only read by [key resolvers](#key-resolvers), which require both: an adapter with `keyResolvers` and a metadata lacking either is refused when it is constructed (`featureUnsupported('key-resolver:metadata')`). `defineMetadata` answers both, and the optional `getPrimaryKey(table)` (the columns the datamodel marks `primary: true`, like a drizzle column's `primary`): a level the fieldset narrows to the keys of a custom resolver whose loads select nothing of it selects that primary key.

To catch schema/datamodel drift (a renamed column, a stale allow-list entry) at boot time instead of as a dead entry, check each schema against its table:

```typescript
import { assertSchemaMatchesTable } from '@rapiq/adapter-drizzle';

assertSchemaMatchesTable(schema, datamodel, 'users');
// throws SchemaTableMismatchError carrying EVERY offending key
```

Plain keys must be columns of the table, dotted keys must be headed by one of its relations, `relations.allowed`/`relations.default` entries must be relations, and `filters.arrays` entries must be columns (reported as `<schema>.filters.arrays:<name>`). Pass the adapter's `keyResolvers` as a fourth argument (`{ keyResolvers }`) to accept the keys they serve (see [Key resolvers](#key-resolvers)); a served prefix is no relation, so a `relations.allowed` entry naming one is reported.

### Field types {#field-types}

There is no schema factory for drizzle; `assertSchemaMatchesTable` also checks declared [`types`](/guide/schemas#field-types) against the `dataType` of each column. drizzle 1.0 spells it `'<type> <constraint>'`: `'number int32'` (any `int*`/`uint*`) is `integer`, another `'number ...'` is `number`, `'string uuid'` is `{ type: 'string', format: 'uuid' }`, `'object date'` (a timestamp, or a date column in `date` mode) is `date`, the string-mode `'string date'` is `{ type: 'string', format: 'date' }` and `'string datetime'`, `'string timestamp'` are `{ type: 'string', format: 'date-time' }`, `'object json'` is `json`, `'bigint int64'` and `'bigint uint64'` are `bigint` (a `bigint` holds the signed 64-bit range, so a value above 2^63 - 1 on an unsigned column is refused with a 400 rather than rounded), `'boolean'` is `boolean`, a plain `'string'` (or `'string enum'`) is `string`; the bare spellings (`string`, `number`, `boolean`, `date`, `json`) are read as well. A type must narrow its column's: `integer` on a `number` column, `{ type: 'string', format: 'uuid' }` on a `string` column, `date` on a string-mode timestamp column, `json` on a `string` column listed in `filters.arrays` pass; `string` on a `number` column or `date` on a plain `string` column throws a `SchemaError` (`SCHEMA_FIELD_TYPE_MISMATCH`, every mismatch listed in its `mismatches`). A column without a `dataType`, or of another one (`buffer`, `array`, custom, text-encoded numbers such as `'string numeric'`), accepts any declaration, and so does a key naming no column.

## Parameter mapping

| Query parameter | findMany config key |
|---|---|
| `filters`    | `where` |
| `fields`     | `columns` |
| `relations`  | `with` (nested `columns` when fields are picked) |
| `sorts`      | `orderBy` (one object, key order carries the priority) |
| `pagination` | `limit` / `offset` |

Unlike Prisma's `select`/`include`, drizzle keeps scalar selection (`columns`) and relation hydration (`with`) in separate keys that compose at every level. An explicitly included relation without direct picks is hydrated whole; a per-relation fieldset (direct `relation.field` picks) narrows it to exactly those columns, matching the projection contract of [@rapiq/adapter-memory](/packages/adapter-memory) ([#847](https://github.com/tada5hi/rapiq/issues/847)). Picks belonging to a deeper relation never narrow the traversed prefix, and a level reached only to project deeper emits `columns: {}` (no scalars of its own).

Every column a [field condition](/guide/schemas#condition-verdicts) reads is force-projected into `columns` (the conditions themselves are enforced post-fetch by `complete()`, through `@rapiq/adapter-memory`'s `redactFieldConditions`, exactly as with the SQL backends). Those operand entries never narrow an include: behind a pick-free whole relation the hydration covers them anyway. The name suffix condition of a [whole-prefix read](/guide/fields#wildcards), which hides some keys below the prefix, is enforced by the same post-fetch pass: the runners apply it, and after your own fetch `await output.complete(records)` does.

```typescript
// fields: ['id', 'realm.name']
{ columns: { id: true }, with: { realm: { columns: { name: true } } } }

// fields: ['id'], relations: ['realm']
{ columns: { id: true }, with: { realm: true } }

// relations: ['items', 'items.realm']
{ with: { items: { with: { realm: true } } } }
```

An unsatisfiable condition (e.g. `in([])`) has no dialect-free false literal in the filter object (drizzle strips an empty `OR` group instead of failing the row set), so it is expressed through the config: `limit: 0` returns no rows on every dialect, and a caller-owned baseline cannot widen it.

## Preserving an application-owned predicate

Rapiq filters **narrow** a query, they never replace it. Hand the adapter a baseline config and the client's conditions are conjoined with your tenant or authorization scope:

```typescript
const { config } = adapter.execute(query, {
    base: { where: { realm_id: realmId } },
});

// where: { AND: [ { realm_id: ... }, { ...client filters } ] }
```

An overriding `columns` replaces the baseline projection (a caller-owned projection is never widened), produced `with` entries join baseline ones, and `orderBy`/`limit`/`offset` follow the override. A produced `with` entry for a relation the fieldset selects replaces the baseline's entry of it; the columns and relations force-projected only for a [field condition](#parameter-mapping) extend the baseline instead (a baseline `true` stays whole, a baseline `columns` gains the operands), so they never narrow what the baseline loads. The merge rules are exported as `mergeConfig(base, override)` for use outside the adapter.

## Negation

rapiq's negated operators (`ne`, `nin`, `notContains`, ...) and `not(...)` groups are the **exact null-inclusive complement** of their positive twin: they match precisely the records the positive form does not. Drizzle renders `NOT` as plain SQL `NOT (...)`, which follows three-valued logic and silently drops rows whose column is `NULL`.

The adapter therefore never applies drizzle's `NOT` to a user condition. It pushes negation down to the leaves (De Morgan, via `@rapiq/core`'s `distributeNegation`) and renders each complement itself; `isNull`/`isNotNull` make every arm expressible in the filter object:

```typescript
// ne('address', 'Mordor')
{ OR: [ { address: { notIlike: 'Mordor' } }, { address: { isNull: true } } ] }

// ne('realm.name', 'master'): realm is an optional to-one relation
{ OR: [
    { realm: { name: { notIlike: 'master' } } },
    { NOT: { realm: true } },      // ...or there is no realm at all
] }
```

The one emitted `NOT` negates a relation **presence test** (`{ realm: true }`), which compiles to `EXISTS` and is two-valued by construction. When metadata proves a column non-nullable the null arm is dropped, because no null can exist there. The result set is identical to `@rapiq/adapter-sql`, `@rapiq/adapter-typeorm`, `@rapiq/adapter-prisma` and `@rapiq/adapter-memory`; the complement law is pinned by the engine-backed parity suite.

**Same-element binding holds.** A relation filter object is a single correlated `EXISTS` scope in drizzle, so conditions sharing a to-many path are factored into ONE object and bind to the same related record, exactly like the per-join-row evaluation of the SQL backends:

```typescript
// and(eq('items.title', 'book'), eq('items.color', 'red'))
{ items: { AND: [
    { title: { ilike: 'book' } },
    { color: { ilike: 'red' } },
] } }
```

A record whose elements satisfy the two conditions only separately does not match, on any backend. Trees mixing root and relation conditions are expanded distributively first (bounded; a tree beyond the bound fails typed instead of degrading), and every quantifier gains a `NOT: { relation: true }` empty-collection arm exactly when its interior holds at the all-null binding an empty collection contributes. [`elemMatch`](/guide/filters#nested-fields) remains the explicit same-element construct and maps onto the same single scope.

## Case sensitivity

String comparison is [case-insensitive by default](/guide/filters#case-sensitivity) across the rapiq backends. Drizzle has no `mode: 'insensitive'`; the fold is expressed through operators, so the adapter takes a provider, and dialect capability decides how far the contract reaches (on sqlite the equality family cannot fold, see the table):

```typescript
new DrizzleAdapter({ provider: 'mysql', metadata });
```

| provider | behavior |
|---|---|
| `pg` | anchored operators use `ilike`; an insensitive equality/membership lowers to `ilike` with a fully escaped operand |
| `mysql` | plain operators: the default `*_ci` collation already compares case-insensitively |
| `sqlite` | `like` is ASCII-case-insensitive, `eq`/`in` are **not**: a documented limitation |

`provider` is required, and an unrecognized name throws rather than falling back: emitting `ilike` on a dialect without it breaks every case-insensitive filter, which is too sharp an edge to guess at.

Because the adapter builds the LIKE operand itself, a lowered equality escapes `%`, `_` and `\` first: `eq('code', '50%')` matches exactly the literal string, never a wildcard pattern. (The Prisma adapter needs a wildcard veto here because Prisma passes the operand through verbatim; this adapter does not.) An insensitive membership decomposes into `ilike` arms per string member, keeping non-string members an exact `in`.

Two boundaries remain. A non-string column never folds. And on dialects without a default LIKE escape character (sqlite), an anchored operator whose text contains a literal `%` or `_` cannot be matched exactly: the adapter fails typed instead of silently widening the match.

Opt individual fields out through the schema:

```typescript
defineSchema<User>({
    filters: { allowed: ['id', 'token'], caseSensitive: ['token'] },
});
```

The opt-out covers the equality family **and** the anchored operators: on `pg`, `startsWith('name', 'foo')` renders `{ name: { ilike: 'foo%' } }` by default and `{ name: { like: 'foo%' } }` for an opted-out field.

The declaration is not consumed automatically: the receiving side forwards it to the adapter, mirroring the [shared contract](/guide/filters#case-sensitivity). The adapter takes `caseSensitive` as a top-level constructor option (a field list, or `true` to opt every field out), and `execute` accepts it as a per-call override:

```typescript
const adapter = new DrizzleAdapter({
    provider: 'pg',
    metadata,
    caseSensitive: schema.filters.caseSensitive,
});

// per call, overriding the constructor value:
adapter.execute(query, { caseSensitive: true });
```

## Key resolvers {#key-resolvers}

A key that is no column of the table, such as a user's `locale` stored as a row of a `user_settings` table, or every key below a [wildcard](/guide/schemas#wildcards) entry `'attributes.*'` stored as `(name, value)` rows, is served by a [key resolver](/guide/key-resolvers), registered by schema name (`defineKeyResolvers()`) and passed as `keyResolvers` (to the adapter, or to one read, added after the adapter's), next to the generic resolvers (`defineComputedKey()`, `defineRemoteKey()`), which a schema may also declare itself (`defineSchema({ keyResolvers })`); a remote key reads by `id` unless it names a `reference`. `keyRelationResolver()` serves keys from the rows of a `many` relation of a table:

```typescript
import { defineKeyResolvers, eq } from '@rapiq/core';
import { DrizzleAdapter, defineMetadata, keyRelationResolver } from '@rapiq/adapter-drizzle';

const adapter = new DrizzleAdapter({
    provider: 'pg',
    metadata: defineMetadata(datamodel, 'users'),
    schema: 'user',
    registry,
    // the keys of every user record a query reaches
    keyResolvers: defineKeyResolvers({
        user: [
            keyRelationResolver({
                relation: 'settings',             // users.settings: many user_settings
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

// with `model: db.query.users` bound: loads and mounts the served keys
const users = await adapter.findMany(query);
```

After an `execute()` of your own, `complete(users)` of its output mounts them on the records `findMany(config)` returned.

| Option | Meaning |
|---|---|
| `relation` | The `many` relation of the records holding the rows. |
| `keys` / `prefix` | Exactly one: the flat names served (a requested name without a row mounts `null`), or the wildcard prefix whose keys are served as a map (`attributes.app.theme` is the key `app.theme`; a key without a row is absent, a record without rows gets `{}`). Anything else is refused when the resolver is created (`key-value:keys-or-prefix`, `key-value:key`, `key-value:prefix`). |
| `keyField`, `valueField` | Columns of the rows holding the stored name (default `name`) and value (default `value`). |
| `filterField` | The column of the rows a filter compares an operand with; default the value column. Loads, and the null check of a filter, keep reading the value column. A row whose value is null never matches an operand. |
| `condition` | A condition every row satisfies, its fields columns of the rows, compared case-sensitively; rows outside it are invisible. |
| `decode` / `encode` | The mounted value of a row (default: the value column), and the form of a filter operand `filterField` holds (`{ value, condition?, fold? }` or a list of them, or-ed (a row matching any form matches the operand; an empty list refuses it), `undefined` refusing it with `keyValueInvalid`; default: a string as it is, a finite number, a bigint or a boolean as its string form; `fold: false` compares the operand without a case fold (a case-insensitive collation, the MySQL and MSSQL default, still compares case-insensitively)). |

The keys are served on every record of the schema the resolver is registered under a query reaches: the root and each relation path whose records have that schema (read from the adapter's `schema` and `registry` options, see [where the schema of a path comes from](/guide/key-resolvers#where-the-schema-of-a-path-comes-from)). Two key relation resolvers of one schema serving one name are refused when the adapter is constructed (`key-value:overlap`), a generic resolver serving a name another one serves with `key-resolver:overlap`; two reading one relation are refused with `key-value:relation-shared`, since a `with` entry names a relation once per level. A name or a prefix the table at a key's path has a column or relation of (`hasField(table, name)`, the table from `getTable(path)`) is refused when the key is read, or when the records are read without a fieldset (`key-resolver:overlap`).

A filter on a served key renders as a relation filter on the rows of the record the key belongs to, the row conditions joined by `AND` (`eq('locale', 'de')` is `settings: { AND: [{ name: { eq: 'locale' } }, { value: { ilike: 'de' } }] }`, the resolver's `condition` leading the `AND` when it has one), behind the to-one hops to it and inside the filter of a to-many relation together with the other conditions on the same element. Supported are `eq`, `ne`, `in`, `nin`, `null` and `not-null`; `not()` renders as `NOT` over the relation filter, a presence test and therefore the exact complement, and `null` matches a record without the row and one whose row holds `null`. The value comparison follows the [case policy](#case-sensitivity) (`ilike` with an escaped operand where the dialect has it). Every other operator is refused with `operatorUnsupported`, a claimed key inside an `elemMatch` interior with `featureUnsupported('filters:key-resolver-elem-match')` and a filter on the prefix itself with `filters:key-resolver-prefix`, both with an issue trace at the key (a 400).

A requested key adds the relation of rows to `with`, restricted to the requested names (`where: { name: { in: [...] } }`), by the [rules every adapter shares](/guide/key-resolvers#what-a-record-read-loads); a claimed key narrows its level like a picked column. `complete(records)` mounts the values onto the records `findMany(config)` returned, in place, and removes the relation of rows again once every load has mounted; a record it hydrated before is left alone, so a second call mounts nothing twice. A call overlapping one in progress waits for it, and a call failing (a custom resolver's mount throwing or rejecting) removes the relations of rows and the columns selected only for the loads from its records as well and leaves them for the next one, which puts both back. A named read mounts only the exact requested names, so a case variant a case-insensitive collation returns for the `in` is not mounted. A whole-prefix read loads every row of the relation: neither its excluded names nor its [name suffix condition](/guide/fields#wildcards) narrow the `with` entry, since a negation under a case-insensitive `LIKE` or collation would drop a case variant (`APP.secret` for `not(startsWith($this, 'app.'))`). the mount subtracts the excluded names, and the post-fetch pass hides the keys the condition fails; `complete` and the runners run both.

The relation of rows belongs to the load: a query that loads it itself (an include of it, a field below it, or a field condition reading it) or a `base` whose `with` loads it at the level of a load is refused with `featureUnsupported('key-value:relation-selected')`, since the load would replace that entry and the mount remove it. The refusal of an include or a field the request named carries an issue trace at it (a 400); a field condition's and the `base`'s are the server's own (a 500). A `base` loading the relation where no load reads it is left alone.

A [custom resolver](/guide/key-resolvers#the-low-level-seam) implements `DrizzleKeyResolver` (with `DrizzleKeyContext`, `DrizzleKeyFragment`, `DrizzleKeyLoad` and `DrizzleKeyLoaded`). A load adds a `relation` of rows to `with` (its `rows` reach the mount with `recordOf(row)`, the record each was read off), reads its rows through `fetch(referenceIds)` for the references of its records (a remote source; its `rows` reach the mount with `referenceOf(record)`, the `KeyLoaded` shape of the other adapters; never called without references; a load reading both is refused with `key-load:read`), or reads none, and names the columns of its level the mount reads in `requires` (the columns of a computed key): a level the fieldset narrows selects them and the `reference` columns in `columns`, and the mount drops them again, unless the fieldset or the `base` selects them; a root the `base` narrows with `columns` (selecting some, or excluding some) without a fieldset gains them likewise. A level the fieldset narrows to keys whose loads select nothing of it (a constant, say) selects its primary key (`getPrimaryKey`), dropped again by the mount, since the engine refuses a level selecting no column and loading no relation; a metadata naming no primary key refuses the level (`featureUnsupported('key-load:primary-key')`). `complete` runs the loads one after the other, each reading for the references its records carry once the earlier loads mounted, and is asynchronous when a `fetch` or a mount answers a Promise. `condition` answers a condition on the key's records, planned before the filter like any other (a field crossing a to-many relation of the metadata is refused with `filters:key-resolver-condition`), `filter` a fragment, a `where` or a boolean (anything else is refused with `filters:key-resolver-fragment`); a resolver with neither `condition` nor `filter` serves keys no filter reads (`filters:key-resolver`, a 400). A resolver claiming a column or relation of the table of its records (`hasField`) is refused when the key is read (`key-resolver:overlap`).

A claimed key is refused as a sort (`featureUnsupported('sorts:key-resolver')`) and as an include (`relations:key-resolver`: a prefix is no relation, read it with `fields=+attributes`, see the [migration note](/guide/relations#key-value-relations)), each with an issue trace at the key the request named (a 400), and as an operand of a field condition (`fields:condition-key-resolver`, without a trace: the condition is the server's own, so the refusal is a 500). `assertSchemaMatchesTable(schema, datamodel, table, { keyResolvers })` accepts the names and wildcard entries the resolvers the schema declares and those registered under its name serve (a wildcard entry must name a column or the prefix of one of them); a served name in `sorts` is a mismatch.

## Limitations

Operators without a drizzle filter equivalent raise a typed `AdapterError` (`FEATURE_UNSUPPORTED`) instead of being approximated:

- `regex`: the filter object exposes no regular-expression operator
- `mod`: no modulo filter
- `size`: no array-length filter
- `elemMatch` on a scalar array and the `$this` element marker: only to-many *relations* have addressable elements
- **ordering by a relation path**: the relational API orders the root by its own columns only; an undocumented nested shape could be silently ignored, and loud beats silent
- **groups and aggregates**: `execute`, `findMany` and `findManyAndCount` refuse a [grouped query](/guide/grouping) with `featureUnsupported('groups')`; the relational query API has no grouping.

`exists()` on a to-many relation is constantly true: it asks whether a *value is present*, and a collection is possibly empty, never absent. That matches [@rapiq/adapter-memory](/packages/adapter-memory).

## Verification

The default test suite already executes every emitted config through a real drizzle engine: in-memory SQLite via `better-sqlite3`, no codegen, no server. `npm run test:db` replays the same parity matrix against PostgreSQL when `DB_TYPE=postgres` names a live server (CI runs it), which is the only place `ilike` exists and the case contract can be measured. Every condition is cross-checked against [@rapiq/adapter-memory](/packages/adapter-memory); the dialect-specific claims on this page are measurements from that suite rather than assumptions.

## Documentation

- [Filters](/guide/filters): operator reference and case semantics
- [Executing Queries](/guide/executing-queries): the adapter surface shared by all backends
