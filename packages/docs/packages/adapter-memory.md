# @rapiq/adapter-memory

Evaluates a parsed [`Query`](/guide/query-ast) against **in-memory data**: plain JavaScript objects and arrays. It is the in-memory sibling of the [SQL](/packages/adapter-sql) and [TypeORM](/packages/adapter-typeorm) adapters: the same visitor-pattern surface, but instead of SQL fragments or a mutated query builder, the visitors compile the AST into plain functions.

```sh
npm install @rapiq/core @rapiq/adapter-memory
```

Typical uses: authorization guards that must agree with what the database query returns (see the [authorization recipe](/guide/recipes/authorization)), in-memory filtering of already-loaded collections, mock backends in tests, and applying a query to data that never lived in a database.

## Usage

Apply a whole query to a collection:

```typescript
import { applyQuery } from '@rapiq/adapter-memory';

const { data, total, pagination } = applyQuery(query, users);
```

- `data`: filtered → sorted → paginated → projected records.
- `total`: the number of matches *before* pagination (for the response `meta` block, mirroring the TypeORM adapter's pagination echo).
- `pagination`: the applied `{ limit, offset }`.

Or compile once and reuse:

```typescript
import { compileQuery } from '@rapiq/adapter-memory';

const compiled = compileQuery<User>(query);

compiled.matches(user);   // evaluate the filters against a single input -> boolean
compiled.apply(users);    // apply the whole query to a collection
```

## Applying a single parameter

Every parameter compiles independently into a plain function:

```typescript
import {
    compileFields,
    compileFilters,
    compilePagination,
    compileSorts,
} from '@rapiq/adapter-memory';
import { and, eq, gte } from '@rapiq/core';

const predicate = compileFilters(and(eq('name', 'Peter'), gte('age', 18)));
predicate({ name: 'Peter', age: 28 }); // true

const comparator = compileSorts(query.sorts);       // (a, b) => number
const projector = compileFields(query.fields);      // (input) => projected
const slicer = compilePagination(query.pagination); // (data) => page
```

Under the hood each `compile*` helper wraps a visitor class (`FiltersVisitor`, `SortsVisitor`, `FieldsVisitor`, `PaginationVisitor`, `QueryVisitor`); subclass those for custom behavior. Compilation validates the AST (unknown operators throw); the compiled functions themselves never throw.

`compileFilters` accepts the open `ICondition` type so custom consumers can share the AST contract. The bundled memory compiler lowers built-in `Filter` / `Filters` semantics only and throws `CONDITION_DETACHED` for an unknown custom kind. Conditions held abstractly (builder output, a schema's `filters.default`, a lowered authorization residual) pass straight through when they use those built-in semantics, with no narrowing cast required.

## Filter semantics

The package aims for **SQL parity**: the same query should select the same records in memory as `@rapiq/adapter-sql`/`@rapiq/adapter-typeorm` select from the database.

### Null & missing values

`undefined`, missing properties and `null` are one absent value (SQL has a single `NULL`).

- Positive operators (`eq`, `lt`, `lte`, `gt`, `gte`, `in`, `mod`, `size`, `contains`, `startsWith`, `endsWith`, `regex`) never match absent values, except `eq(field, null)`, `in` with a `null` element, and `exists(field, false)`.
- **Negated operators are exact complements**: `ne`, `nin`, `notContains`, `notStartsWith` and `notEndsWith` *do* match absent values. `ne('name', 'Peter')` matches a record without a name.
- `exists` means *has a non-null value* (SQL `IS NOT NULL`), not Mongo's "property present".
- Type mismatches evaluate to `false`, never to an error.

### Date values

A record value that is a `Date` reads a string operand as the instant it denotes, so `gte('created_at', '2026-08-23T00:00:00.000Z')` selects the window it describes rather than nothing. No metadata is needed: a `Date` never crosses the wire, so the pair identifies itself. The reverse pair aligns alike: the `Date` a [`date` field type](/guide/filters#field-types) casts its operand to compares with a record's `Date` by time and with an ISO string the record holds as the instant it denotes. Two strings stay strings (a column may well hold ISO text), and a number stays incomparable against a `Date`, since this backend infers temporality from the value alone. See [date values](/guide/filters#date-values) for the fleet-wide contract.

A `BigInt` operand (a [`bigint` field type](/guide/filters#field-types)) marks its field as a 64-bit integer column in the same way: integer text and an integer-valued number on the record side (a driver hydrates such a column as a string) are compared as the `BigInt` they spell exactly, numerically, so `'9'` sorts below `'10'`, `'9007199254740993'` equals `9007199254740993n` and `1e20` is greater than `5n`. A number with a fraction orders against the `BigInt` by its exact value and never equals it. Any other value stays unequal and incomparable.

### String matching

`contains`, `startsWith`, `endsWith` (and their negations) are **case-insensitive by default** and treat the filter value as a literal: the compiler escapes it into an anchored regular expression, so metacharacters match themselves. Numbers are matched by their decimal string form; other value types never match. (`@rapiq/adapter-sql` renders the same operators as an escaped `LIKE` pattern rather than a regex; the selected records are the same, the spelling is not.)

String **equality** (`eq` / `ne` / `in` / `nin`) is [case-insensitive by default](/guide/filters#case-sensitivity) too. Opt fields out via the `caseSensitive` option, mirroring a schema's `filters.caseSensitive` list:

```typescript
applyQuery(query, users, { caseSensitive: ['id'] });
compileFilters(eq('id', 'aBc'), { caseSensitive: ['id'] });
```

`caseSensitive: true` keeps **every** comparison exact: for evaluating arbitrary condition trees whose field keys aren't known upfront, e.g. caller-supplied authorization policies:

```typescript
compileFilters(condition, { caseSensitive: true });
```

Both forms govern the equality family **and** the anchored operators: an opted-out field compares with plain string equality and compiles its pattern without the `i` flag, so `contains('name', 'ETER')` matches `PETER` but not `Peter`. `caseSensitive: false` equals the default. The `regex` operator is never affected: its case handling comes from the pattern's own `i` flag.

::: warning Regex patterns run as-is
The `regex` operator compiles the query's pattern with JavaScript's backtracking `RegExp` engine and evaluates it against every record: a crafted pattern (nested quantifiers) over long field values can burn CPU (ReDoS). Compilation only rejects invalid syntax. The URL dialects cannot carry a regex, but the [mongo dialect](/packages/parser-mongo) accepts `$regex`; when queries originate from untrusted input, gate the operator with the schema's `filters.validate` hook. See the [regex trust model](/guide/filters#regex-trust-model).
:::

### Join-row binding

Dotted paths emulate the SQL adapter's joins: all conditions on one relation path bind to the **same array element**, and the record matches if *some* assignment of elements satisfies the whole filter tree. An empty or absent array contributes one all-`null` row, like a LEFT JOIN.

```typescript
const user = {
    items: [
        { id: 1, active: false },
        { id: 2, active: true },
    ],
};

// no single item is both id=1 and active -> no match (sql join parity)
compileFilters(and(eq('items.id', 1), eq('items.active', true)))(user); // false

// same-element matching, stated explicitly
compileFilters(elemMatch('items', and(eq('id', 1), eq('active', true))))(user); // false
```

Every `elemMatch` node opens its **own quantifier scope**: its interior conditions share one element, but two `elemMatch` nodes on the same field (or an `elemMatch` beside a dotted condition) bind independently (Mongo `$elemMatch` semantics). Where SQL has no opinion (a *leaf* value that is an array, e.g. `tags: ['a', 'b']`), Mongo element semantics apply: `eq('tags', 'a')` is membership, `in` is intersection.

### ITSELF (element-level conditions)

Inside an `elemMatch` interior, the `ITSELF` marker addresses the array element itself: the shape the mongo parser produces for element-level `$elemMatch` and `$all`:

```typescript
import { ITSELF, elemMatch, gt, eq, and } from '@rapiq/core';

// { scores: { $elemMatch: { $gt: 5 } } }
compileFilters(elemMatch('scores', gt(ITSELF, 5)))({ scores: [3, 7] }); // true

// { tags: { $all: ['a', 'b'] } }: one independent element match per value
compileFilters(and(
    elemMatch('tags', eq(ITSELF, 'a')),
    elemMatch('tags', eq(ITSELF, 'b')),
))({ tags: ['a', 'b'] }); // true
```

`ITSELF` conditions only match **real array elements**: a missing field, a scalar, a to-one object or an empty array never matches (no NULL-row fallback, mirroring Mongo's `$elemMatch`). Outside an `elemMatch` interior the marker is a typed error.

### Divergences

| Case | @rapiq/adapter-memory | Baseline |
|---|---|---|
| Per-leaf array quantification | same-element binding | Mongo/ucast quantify each dotted condition independently |
| Multiple `elemMatch` on one field | independent element bindings | SQL adapter: one join alias, same row |
| `exists` | is-not-null | Mongo: property presence |
| `contains` family | case-insensitive | Mongo/ucast: case-sensitive |
| `Field.condition` | applied while projecting | SQL adapters: column projected unconditionally, condition applied [post-fetch](#field-visibility-gates) |

## Fields & relations projection

The data is already in memory, so `relations` never *adds* anything, and it never prunes either (without entity metadata, an embedded value object is indistinguishable from a relation). Projection follows the TypeORM adapter:

- No selected fields → **identity**: records pass through untouched (same references).
- Selected fields → only the picked properties survive; dotted picks (`items.title`) project into nested objects and arrays.
- `-`-flagged entries are dropped, never subtracted; subtract-from-default is resolved at parse time by the schema.
- An **included relation without direct picks keeps its whole subtree** alongside a sparse field selection; a per-relation fieldset narrows the include to exactly those picks (TypeORM parity, [#847](https://github.com/tada5hi/rapiq/issues/847)). Picks belonging to a *deeper* relation never narrow the traversed prefix.

### Field conditions {#field-visibility-gates}

A schema's `fields` [validate hook](/guide/schemas#condition-verdicts) may answer with a condition instead of a boolean, which lands on the `Field` node as `Field.condition`: *this column is visible only on records satisfying the condition*. The projector applies those conditions automatically: on a record that fails one, the key is omitted from the projected output. **No record is ever removed**: a condition constrains a value, never the row set.

The SQL backends cannot express that in a statement (a selection has to stay a bare column for entity hydration), so they project the column for every row and apply the conditions afterwards. Two helpers are exported for that post-fetch pass:

```typescript
import { applyFieldConditions, compileFieldConditions } from '@rapiq/adapter-memory';

const entities = await queryBuilder.getMany();

// array form: returns a new array, input untouched
const output = applyFieldConditions(query.fields, entities);

// single-record form: (record) => redacted record
const redact = compileFieldConditions(query.fields);
const one = redact(entity);
```

Records with nothing to hide are passed through **by reference**; only affected records are replaced by a shallow redacted copy. `redactFieldConditions(query.fields, entities)` is the in-place form: it deletes what the conditions deny (and every internal field) from the given records and their related records, which keep their identity and prototype, and resolves every verdict on the untouched records first. The `complete()` of a typeorm, prisma or drizzle `execute()` output runs it. The helpers take the same options as `compileFilters` as their last argument (e.g. `{ caseSensitive: [...] }`), so a field condition evaluates exactly like the equivalent filter would.

The same pass applies the name suffix condition of a [whole-prefix read](/guide/fields#wildcards) (`Field.nameSuffixCondition`, a condition over the suffix after the prefix): it keeps only the keys of the map at that field (`attributes: { ... }`) that satisfy it, compared case-sensitively since the condition is server-authored. This pass is where every backend enforces it, for a map column and for a map a [key resolver](/guide/key-resolvers) mounted alike. The projector applies it too, so a map read in memory and a map fetched by another backend expose the same keys.

A map the objects carry (`attributes`, admitted by a [wildcard entry](/guide/schemas#wildcards)) works as is: `attributes.department` resolves as a nested property. A literal dotted key such as `app.theme` cannot be addressed that way, since a dotted key splits into path segments. Serve such keys through a [key resolver](#key-resolvers) instead, which reads everything after the prefix as one key.

## Key resolvers {#key-resolvers}

A key that is no property of the records, such as a user's `locale` kept as a row of a `user_settings` list, or every key below a [wildcard](/guide/schemas#wildcards) entry `'attributes.*'` kept as `(name, value)` rows, is served by a [key resolver](/guide/key-resolvers), registered by schema name (`defineKeyResolvers()`) and passed as `keyResolvers` to `applyQuery`, `compileQuery`, `applyGroupedQuery`, `compileGroupedQuery` or `compileFilters`, next to the generic resolvers (`defineComputedKey()`, `defineRemoteKey()`), which a schema may also declare itself (`defineSchema({ keyResolvers })`). The `schema` option names the schema of the records (a name or a schema object) and `registry` the registry of their relations. `keyRowsResolver()` serves keys from `(name, value)` rows held in memory:

```typescript
import { defineKeyResolvers, eq } from '@rapiq/core';
import { applyQuery, keyRowsResolver } from '@rapiq/adapter-memory';

// the keys of every user record, the root users and those of `realm.users` alike
const keyResolvers = defineKeyResolvers({
    user: [
        keyRowsResolver({
            rows: settings,                   // { userId, kind, name, value }[]
            foreignKey: 'userId',
            keys: ['locale', 'colorMode'],    // flat names
            condition: eq('kind', 'ui'),      // condition every row satisfies
        }),
        keyRowsResolver({
            rows: attributes,
            foreignKey: 'userId',
            prefix: 'attributes',             // every key below attributes.*
        }),
    ],
});

const { data } = applyQuery(query, users, { keyResolvers, schema: 'user', registry });
```

| Option | Meaning |
|---|---|
| `rows` | The rows, read when the query runs, never when it is compiled: a compiled query's filters and its mounts both see a row added to the array before the next `apply` (filters index the rows once per `apply`, a standalone `compileFilters` predicate on every call). |
| `keys` / `prefix` | Exactly one: the flat names served (a requested name without a row mounts `null`), or the wildcard prefix whose keys are served as a map (`attributes: { department: 'sales' }`; `attributes.app.theme` is the key `app.theme`; a key without a row is absent, a record without rows gets `{}`). Anything else is refused when the resolver is created (`key-value:keys-or-prefix`, `key-value:key`, `key-value:prefix`). |
| `foreignKey`, `keyColumn`, `valueColumn` | Row properties: the one naming the parent record, the stored name (default `name`) and the stored value (default `value`). |
| `filterColumn` | The row property a filter compares an operand with; default the value property. Loads, and the null check of a filter, keep reading the value property. A row whose value is null never matches an operand. |
| `reference` | The property of the records the foreign key references, read by its path (`identity.id`); default `id`. |
| `condition` | A condition every row satisfies (`eq('kind', 'ui')`), its fields row properties, compared case-sensitively; rows outside it are invisible. |
| `decode` / `encode` | The mounted value of a row (default: the value property), and the form of a filter operand `filterColumn` holds (`{ value, condition?, fold? }` or a list of them, or-ed (a row matching any form matches the operand; an empty list refuses it), `undefined` refusing it with `keyValueInvalid`; default: a string as it is, a finite number, a bigint or a boolean as its string form; `fold: false` compares the operand exactly). |

A filter on a served key checks whether the record the key belongs to (the root record, or the element bound to the relation path, any element of a to-many relation) has a row of that name with a matching value: `eq`, `ne`, `in`, `nin`, `null` and `not-null`, with the semantics of the SQL adapters. `not()` is the exact complement, and `null` matches a record without the row and one whose row holds `null`. A row value is compared in the form a side table stores it, the form the default `encode` gives an operand: a row holding the number `30` matches `eq('age', 30)` and `eq('age', '30')` alike, as a text column holding `'30'` would. The comparison of a string follows the usual case policy. Every other operator is refused with `operatorUnsupported`, a claimed key inside an `elemMatch` interior with `featureUnsupported('filters:key-resolver-elem-match')` and a filter on the prefix itself with `filters:key-resolver-prefix`, both with an issue trace at the key (a 400).

A read loads by the [rules every adapter shares](/guide/key-resolvers#what-a-record-read-loads) and mounts the values onto copies of the returned records (the input is never mutated; a record two relation paths reach is copied for each) before the projection; a named read mounts only the exact requested names, and exclusions subtract the exact excluded ones: a claimed key of the fieldset is projected as the property it is mounted under, the map for a key of a prefix. The name suffix condition of a whole-prefix read is applied by the projection, as described above. A prefix is read whole through the fieldset (`fields=+attributes` next to the default projection, `fields=attributes` alone): an include naming a claimed key (`include=attributes`) is refused with `featureUnsupported('relations:key-resolver')`, see the [migration note](/guide/relations#key-value-relations).

A claimed key is refused as a sort (`featureUnsupported('sorts:key-resolver')`), a group or an aggregate (`groups:key-resolver`, `aggregates:key-resolver`) and an include (`relations:key-resolver`), each with an issue trace at the key the request named (a 400), and as an operand of a field condition (`fields:condition-key-resolver`, without a trace: the condition is the server's own, so the refusal is a 500). Two key rows resolvers of one schema serving one name are refused when the query is compiled (`key-value:overlap`), a generic resolver serving a name another one serves with `key-resolver:overlap`. A query with key resolvers but no schema information is refused as a whole (`key-resolver:schema`, a 500).

A [custom resolver](/guide/key-resolvers#the-low-level-seam) implements `MemoryKeyResolver` (with `MemoryKeyContext`, `MemoryKeyFragment`, `MemoryKeyLoad` and `MemoryKeyLoaded`): `condition` answers a condition on the key's records, planned before the filter like any other (see [the low-level seam](/guide/key-resolvers#the-low-level-seam); memory knows no relation metadata, so it refuses such a condition with `filters:key-resolver-condition` when a record holds an array on a relation path the condition crosses, a to-many relation and a JSON array alike), `filter` a fragment, a predicate over the record the key belongs to (`null` for an absent relation; anything but a function is refused with `filters:key-resolver-fragment`); a load reads its rows with `fetch(referenceIds)` for the references of its records (never called without references) or reads none (a key computed from the record, which keeps every property, so `requires` has no effect here). The loads of a page run one after the other in plan order, each fetching for the references its records carry once the earlier loads mounted. A `fetch` or a `mount` may answer with a Promise, a remote source say: run the query with `applyQueryAsync(query, data, options)` or `compileQuery(query, options).applyAsync(data)`, which await each fetch and each mount in turn; the filters stay synchronous. The synchronous `apply()`, `applyQuery()` and `projector` refuse a Promise with `featureUnsupported('key-resolver:async-mount')`, without an issue trace (a 500: the server picked the synchronous call). They refuse it once the resolver answered with it: the `fetch` (or `mount`) was called and its work has started, so an asynchronous resolver must not be handed to them. Memory knows no columns, so it cannot refuse a resolver claiming a property of the records: keep a custom resolver's keys apart from them.

## Sorting & pagination

- Multi-key stable sort; absent values sort last ascending, first descending (pg semantics).
- Dotted sort paths traverse to-one objects; to-many paths resolve as absent.
- An explicit `limit: 0` is a value, not absence: it returns no rows, matching every other backend (TypeORM takes 0 rows; the prisma and drizzle configs return none on a real engine). A negative limit and a non-positive offset are ignored.

## Grouped queries {#grouped-queries}

`compileQuery` / `applyQuery` refuse a query carrying [groups or aggregates](/guide/grouping). The grouped entry points evaluate it in memory with the same answer the SQL adapters give, which makes them the parity oracle for tests:

```typescript
import { applyGroupedQuery, compileGroupedQuery } from '@rapiq/adapter-memory';

const { data, total, pagination } = applyGroupedQuery(query, events);

const run = compileGroupedQuery(query);
run(events);
```

The pipeline is filter, group, aggregate, sort (explicit sorts, then every group key they do not name ascending), then paginate; `total` is the number of groups before pagination. Relations are ignored. Semantics:

- a bucket reads the value like a [date operand](#date-values) and truncates it to the UTC hour, day or month (`toISOString()`); a value that is not a date lands in the `null` group;
- `null` / missing is a group of its own, sorted last ascending like PostgreSQL (MySQL and SQLite sort it first); group keys compare exactly and case-sensitively;
- `count()` counts records, `count(field)` non-null values; `sum` adds every value `Number` reads as finite (numbers, bigints and numeric strings such as a driver-hydrated decimal `'1.5'`; a blank string, a boolean or a `Date` is skipped) and is `null` when there are none;
- aggregates without groups give exactly one row (over no records: `count` 0, `sum` `null`); groups over no records give no rows.

The same `options` as `compileFilters` (e.g. `{ caseSensitive }`) apply to the filter step.

## Errors

Compilation throws a typed `AdapterError` for structural problems:

- an unknown filter operator or compound operator → `ErrorCode.OPERATOR_UNSUPPORTED`,
- a malformed `elemMatch` or `regex` value → `ErrorCode.FEATURE_UNSUPPORTED`,
- a grouped query on `compileQuery` / `applyQuery`, or an unresolved or unknown group or aggregate function on the grouped entry points → `ErrorCode.FEATURE_UNSUPPORTED` (feature tags in [Grouping & Aggregates](/guide/grouping#errors)).

Evaluation itself never throws: a guard is `if (!predicate(input)) { ... }`.
