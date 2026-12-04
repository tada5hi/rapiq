# @rapiq/adapter-prisma

Serializes a parsed [`Query`](/guide/query-ast) into a **Prisma argument object**: filters become `where`, fields become `select`, relations become `include`, sorts become `orderBy` and pagination becomes `take`/`skip`.

```sh
npm install @rapiq/core @rapiq/adapter-prisma
```

Unlike the TypeORM adapter there is nothing to mutate: the adapter is a pure serializer that returns a plain object. `@prisma/client` is neither a runtime nor a peer dependency of this package. It is a devDependency only, because the test suite runs the emitted arguments through a real engine.

## Usage

```typescript
import { PrismaAdapter, defineMetadata } from '@rapiq/adapter-prisma';

const adapter = new PrismaAdapter({
    model: prisma.user,
    // the model facts; hand-written on prisma 7 (see Model metadata)
    metadata: defineMetadata(datamodel, 'User'),
});

const { args, pagination } = adapter.execute(query);

const users = await prisma.user.findMany(args);
```

A model delegate binds the model name, the active provider and the runners; `metadata` supplies the model facts the serializer needs (see [Model metadata](#model-metadata) for the shape and why). On Prisma 6 classic builds the datamodel can also be read off the client, so the delegate alone suffices there; Prisma 7 prunes the runtime datamodel, which is why the example passes it explicitly. `pagination` echoes the limit/offset actually applied, e.g. for a response `meta` block.

Bind your generated argument type so the call site stays type-checked:

```typescript
const adapter = new PrismaAdapter<Prisma.UserFindManyArgs>({ /* … */ });
```

Because the adapter produces a value instead of writing into a builder, it is **stateless**: construct one instance per model and share it across requests. To combine several queries, compose them *before* serializing with [`mergeQueries`](/guide/merging-queries) or `query.filters.and(...)`; the adapter deliberately has no accumulation API.

## Running the query

A model-bound adapter can also run what it serialized, the counterpart of the typeorm adapter applying its state to the bound query builder:

```typescript
const rows = await adapter.findMany(query);
const total = await adapter.count(query);
```

`count` sees the query's filters (and any baseline `where`) but never the page window: the pre-pagination total a response meta block reports. The two compose however your endpoint needs them; there is deliberately no bundled rows-plus-total call, because it would hide a second query and, without a transaction, could pair mutually inconsistent results. On an adapter constructed with explicit `{ provider, metadata }` the runners reject with a typed error, since there is nothing to run against; `execute()` stays the pure serializer either way.

::: warning
`findMany` refuses (typed) a query whose fields carry a [visibility condition](/guide/schemas#condition-verdicts): those conditions are enforced post-fetch, and returning the delegate's rows raw would ship the hidden values unredacted. Serialize with `execute()` and run the fetched rows through `applyFieldConditions` of [@rapiq/adapter-memory](/packages/adapter-memory) instead. `count` is unaffected: a condition changes column visibility, never the row set. The name suffix condition of a [whole-prefix read](/guide/fields#wildcards), which hides some keys below the prefix, is enforced by the same post-fetch pass, so `findMany` refuses a query carrying one too.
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

A fifth question, `isDate`, is **optional**: where it answers, a [date operand](/guide/filters#date-values) is bound as a `Date` and an unreadable one is refused; where it does not, operands pass through as they arrived, which is what the adapter did before the question existed. `defineMetadata` answers it for every `DateTime` field, so a hand-written `IMetadata` implementation keeps working unchanged. On Prisma 6 classic builds the client-bound form above derives all of it; on Prisma 7 the runtime datamodel no longer carries cardinality or nullability, so the binding takes `metadata` alongside the delegate. The fully explicit form takes the same facts by hand:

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

Every column a [field visibility gate](/guide/schemas#condition-verdicts) reads is force-projected into the `select` (the gates themselves are enforced post-fetch via `@rapiq/adapter-memory`'s `applyFieldConditions`, exactly as with the SQL backends). Those operand entries never narrow an include: behind a pick-free whole relation the hydration covers them anyway.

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

A record whose elements satisfy the two conditions only separately does not match, on any backend. Trees mixing root and relation conditions are expanded distributively first, so the guarantee also covers nested expression-dialect input. [`elemMatch`](/guide/filters#elemmatch) remains the explicit same-element construct.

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

## Limitations

Operators without a Prisma equivalent raise a typed `AdapterError` (`FEATURE_UNSUPPORTED`) instead of being approximated:

- `regex`: no connector exposes a regular-expression filter
- `mod`: no modulo filter
- `size`: no array-length filter
- the `$this` element marker: the element itself is not addressable
- **sorting by a to-many relation path**: not expressible in Prisma (only `_count` is). The adapter checks `metadata.isToMany(...)` for every relation segment along a dotted sort name and raises `featureUnsupported('sorts:relation')` before building `orderBy`, instead of emitting the sort as written and letting Prisma reject it with a non-rapiq error; ordering by a to-one relation path is unaffected. This matches the typed refusal [@rapiq/adapter-drizzle](/packages/adapter-drizzle) throws for every relation-path sort.
- **groups and aggregates**: `execute`, `findMany` and `count` refuse a [grouped query](/guide/grouping) with `featureUnsupported('groups')`. Prisma's `groupBy` cannot bucket a date column; run grouped reads through [@rapiq/adapter-sql](/packages/adapter-sql#grouped-queries) or [@rapiq/adapter-typeorm](/packages/adapter-typeorm#grouped-queries).

- **key-value relations**: `assertSchemaMatchesModel` refuses a schema that declares `relations.keyValue`, since [key-value relations](/guide/relations#key-value-relations) cannot be served by this adapter. A query whose relation carries a parser-bound key gate (`Relation.keyValueGate`) is refused at execute time with `featureUnsupported('relations:key-value-gate')`.

One further deviation is worth knowing:

- **`elemMatch` targets a to-many relation.** Applying it to a to-one relation emits `some`, which Prisma rejects.
- **SQLite compares case-sensitively.** It has no `mode: 'insensitive'` and its `=` is case-sensitive, so the case-insensitive default does not hold there. `contains`/`startsWith`/`endsWith` are ASCII-case-insensitive via `LIKE`. Column-level `COLLATE NOCASE` is the fix. This is measured by the engine suite, not assumed.

## Verification

`npm run test:db` runs the whole parity matrix through a real Prisma client: against SQLite by default, and against PostgreSQL when `DB_TYPE=postgres` names a live server (CI runs both). Every condition is executed three ways: through the engine, through [@rapiq/adapter-memory](/packages/adapter-memory), and through an in-test evaluator, and all three must select the same records. The connector-specific claims on this page (the case contract, the wildcard behaviour) are measurements from that suite rather than assumptions.

A note on `exists()`: it asks whether a *value is present*, so on a to-many relation it is always true: a collection is possibly empty, never absent. That matches [@rapiq/adapter-memory](/packages/adapter-memory); "has no elements" is a different question that `exists` does not ask.

## Documentation

- [Filters](/guide/filters): operator reference and case semantics
- [Executing Queries](/guide/executing-queries): the adapter surface shared by all backends
