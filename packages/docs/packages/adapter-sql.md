# @rapiq/adapter-sql

Turns query AST nodes into **parameterized SQL fragments**. Database-agnostic: per-database behavior is injected as a small dialect option object, not a subclass. It is also the foundation the [TypeORM adapter](/packages/adapter-typeorm) builds on.

```sh
npm install @rapiq/core @rapiq/adapter-sql
```

## Dialects

A dialect is a handful of callbacks:

```typescript
type DialectOptions = {
    escapeField: (input: string) => string,      // mysql: `field`, pg: "field", mssql: [field]
    paramPlaceholder: (index: number) => string, // pg: $1, mysql: ?
    regexp?: (field: string, placeholder: string, ignoreCase: boolean) => string,
    caseFold?: (input: string) => string,        // default: lower(input); mysql/mssql: identity
    castText?: (input: string) => string,        // pg: input::text; otherwise implicit coercion
    caseFoldLike?: (input: string) => string,    // default: caseFold; sqlite: identity
    mod?: (field: string, divisorPlaceholder: string, remainderPlaceholder: string) => string,
    // default: mod(field, divisor) = remainder; mssql: field % divisor = remainder
};
```

Presets ship for `pg`, `mysql`, `sqlite`, `mssql` and `oracle`:

```typescript
import { mysql, pg } from '@rapiq/adapter-sql';
```

`resolveDialect(name)` maps a driver/connection type name (e.g. TypeORM's `connection.options.type` or a knex client name) to the matching preset (`postgres`, `mariadb`, `better-sqlite3`, `oracledb`, …) and returns `undefined` for unknown names:

```typescript
import { resolveDialect } from '@rapiq/adapter-sql';

resolveDialect('mariadb'); // mysql preset
```

::: warning Dialects without regex support
The `mssql` and `sqlite` presets omit the `regexp` callback: SQL Server has no regex operator, and stock SQLite ships without a `REGEXP` function. The callback serves the `regex` filter operator **only**, so on those two presets that operator throws a typed `AdapterError` (`ErrorCode.FEATURE_UNSUPPORTED`) and nothing else is affected. The `contains` / `startsWith` / `endsWith` operators render as `LIKE` on every preset, regex-capable or not (see [String matching](#string-matching)).
:::

No single `mod` spelling works everywhere: `pg`, `mysql`, `sqlite` and `oracle` render `mod(field, divisor) = remainder` (a `MOD()` function or equivalent); `mssql` has no `MOD()` function, so its preset renders `field % divisor = remainder` instead, using SQL Server's modulo operator. A custom dialect that omits the `mod` callback raises a typed `AdapterError` (`ErrorCode.FEATURE_UNSUPPORTED`, feature `filters:mod`) for the `mod` filter operator, exactly like an omitted `regexp`.

::: warning SQLite needs a build with math functions
SQLite's `mod()` is a [math function](https://sqlite.org/lang_mathfunc.html): available since SQLite 3.35, and only in builds compiled with `SQLITE_ENABLE_MATH_FUNCTIONS`. Every mainstream Node driver enables it (`better-sqlite3`, `node:sqlite`, `sqlite3`), so the preset renders `mod(...)`; a build without it reports `no such function: mod`. Some embedded targets the preset also covers (`sql.js`, `cordova`, `react-native`, `capacitor`, `expo`, `nativescript`) make no such guarantee, so override the callback there:

```typescript
import { sqlite } from '@rapiq/adapter-sql';

const dialect = {
    ...sqlite,
    // `%` is core syntax and always available, but SQLite casts both
    // operands to INTEGER: `5.5 % 2` is 1, whereas `mod(5.5, 2)` is 1.5.
    // Only equivalent for integer operands.
    mod: (field: string, divisor: string, remainder: string) => `${field} % ${divisor} = ${remainder}`,
};
```

Setting `mod: undefined` instead turns the operator into the typed `filters:mod` refusal, which is the safer choice when non-integer operands are possible: `@rapiq/adapter-memory` evaluates `mod` with JavaScript's `%` (float-capable), so an integer-casting `%` would answer differently for the same query.
:::

## The root adapter

Each parameter has an adapter/visitor pair (`FieldsAdapter`/`FieldsVisitor`, `SortsAdapter`/`SortsVisitor`, `PaginationAdapter`/`PaginationVisitor`, `RelationsAdapter`/`RelationsVisitor`) that collects the walked state: selected columns, order map, limit/offset, relation paths. A root `Adapter` bundles all five; `execute(query)` walks a whole `Query` into it and returns the accumulated clause fragments:

```typescript
import { Adapter, pg } from '@rapiq/adapter-sql';

const adapter = new Adapter({ ...pg, rootAlias: 'user' });

const fragments = adapter.execute(query);
// {
//     columns: ['"user"."id"', '"user"."name"', '"r5_realm"."name"'],
//     where: '("user"."age" >= $1 and ...)',
//     params: [18, ...],
//     orderBy: ['"user"."age" DESC'],
//     limit: 25,
//     offset: 50,
//     relations: ['realm'],   // canonical paths, parents included
// }
```

Construct the `Adapter` **per request**: it accumulates per-call state; the shareable, long-lived part is the options object.

`@rapiq/adapter-sql` deliberately stops at fragments: composing the final `SELECT` statement (in particular `FROM`/`JOIN` conditions, which require knowledge of the table layout) is the job of the caller or a backend adapter. That's exactly what [`@rapiq/adapter-typeorm`](/packages/adapter-typeorm) does for TypeORM.

::: warning Alias convention
Fragments reference joined columns through the exported `buildRelationAlias(path)` derivation. It length-prefixes every path segment (`realm` → `r5_realm`, `role.realm` → `r4_role_5_realm`), so `role_realm` and `role.realm` cannot collapse onto one alias. Use the same helper when rendering `JOIN` clauses from `relations`, or inject one convention through the `relationAlias` adapter option. Keep a custom derivation collision-free and within your database's identifier length limit.
:::

### Dotted paths & relations

A dotted field path (`realm.name`) references a joined relation by default: the prefix registers with the relations adapter and the fragment renders against the derived join alias. Backends where a dotted prefix is not necessarily a relation override `isRelationPath(path)` on the relations adapter (default: `true`); segments only count as a relation path while the hook confirms them, and the remainder stays part of the column name, rendered against the parent alias (the root alias, or the last confirmed relation's join alias). The [TypeORM adapter](/packages/adapter-typeorm) implements the hook via entity metadata so [embedded column paths](/packages/adapter-typeorm#embedded-columns) such as `profile.firstName` don't produce a bogus join.

## Rendering filters standalone

The filters adapter accumulates conditions while a visitor walks the tree, then hands back SQL plus bound parameters:

```typescript
import {
    FiltersAdapter, FiltersVisitor, RelationsAdapter, pg,
} from '@rapiq/adapter-sql';

const filters = new FiltersAdapter(new RelationsAdapter(), pg);

query.filters.accept(new FiltersVisitor(filters));

const [sql, params] = filters.getQueryAndParameters();
// sql:    (lower("name") like lower($1) escape '!' and "age" >= $2)
// params: ['%jo%', 18]
```

Values are always bound as parameters, never interpolated into the SQL string. Built-in dialects quote identifiers and double any closing quote inside them. Custom `escapeField` callbacks must escape embedded delimiters too.

This package emits fragments and leaves the binding to the caller, so operands pass through as they arrived. Override `bindValue(field, value)` on the filters adapter to prepare an operand for the column it addresses: it receives every equality and ordering operand (patterns and modulo operands are not values of the column's domain and skip it). [@rapiq/adapter-typeorm](/packages/adapter-typeorm#date-columns) overrides it to bind [date values](/guide/filters#date-values) in their column's storage form.

### Null semantics

A `null` filter value is rewritten to the SQL null predicates instead of being bound as a parameter (which would match nothing):

| Filter | SQL |
|---|---|
| `eq(field, null)` | `field IS NULL` |
| `ne(field, null)` | `field IS NOT NULL` |
| `in(field, [a, null])` | `(field IN (...) OR field IS NULL)` |
| `nin(field, [a, null])` | `(field NOT IN (...) AND field IS NOT NULL)` |

An empty list never matches: `in(field, [])` renders `1 = 0` and `nin(field, [])` renders `1 = 1` (instead of the invalid `IN ()`).

Negated operators are **exact complements** of their positive twins: a record that does not match `eq(field, a)` matches `ne(field, a)`, including records where the column is `NULL`. Since a bare SQL negation drops `NULL` rows under three-valued logic, negations render null-inclusively:

| Filter | SQL |
|---|---|
| `ne(field, a)` | `(field <> ? OR field IS NULL)` |
| `nin(field, [a, b])` | `(field NOT IN (...) OR field IS NULL)` |
| `notContains(field, a)` (also `notStartsWith` / `notEndsWith`) | `(field NOT LIKE ? ESCAPE '!' OR field IS NULL)` |

### String matching

For a known non-string column, the visitor uses the dialect's optional `castText` callback before `LIKE`. PostgreSQL emits `field::text`, allowing numeric matching such as `contains('age', '1')` on `18`; other presets keep their implicit coercion. The TypeORM adapter supplies column metadata and preserves native `citext` matching. Standalone SQL has no column metadata: a custom filters adapter must override `isCaseFoldable(field)` to identify non-string fields. Equality and explicit `regex` filters are unchanged.

The `contains` / `startsWith` / `endsWith` operators (and their negations) render as `LIKE` on **every** dialect, with the value escaped and wrapped into the matching pattern:

| Filter | Pattern | SQL (pg) |
|---|---|---|
| `startsWith(field, 'foo')` | `foo%` | `lower("field") like lower($1) escape '!'` |
| `endsWith(field, 'foo')` | `%foo` | `lower("field") like lower($1) escape '!'` |
| `contains(field, 'foo')` | `%foo%` | `lower("field") like lower($1) escape '!'` |
| `notContains(field, 'foo')` | `%foo%` | `(lower("field") not like lower($1) escape '!' or "field" is null)` |

Previously the regex-capable presets built an anchored regular expression instead (`field ~* '^foo'`). `LIKE` replaced it because a regex predicate can cost an index: measured on MySQL 9.7.1 over 50k rows with a btree index, `col regexp '^sales/' = 1` examined all 50,000 rows (a covering index scan) where `col like 'sales/%'` examined 50 (a range scan). On Postgres 18.4 the two are equivalent (`col ~ '^sales/'` and `col like 'sales/%'` produce the identical Index Cond on a `text_pattern_ops` index), so nothing is lost there either. `LIKE` is also what every other backend adapter emits, so the rendering is uniform now. The `regexp` dialect callback stays reserved for the `regex` operator alone.

The fold is not free either: `lower()` copies the whole column value per row, where the regex could stop at the anchor, so an unindexed `startsWith` over a wide text column is measurably slower folded than it was as a regex. List such a column in `caseSensitive` when exactness is acceptable.

Only `startsWith` can win a **btree** index that way: `contains` (`%foo%`) and `endsWith` (`%foo`) cannot use one, exactly as they could not under a regex.

::: warning Postgres trigram indexes
`pg_trgm` is the exception, and the one configuration this change makes slower. A `gin (col gin_trgm_ops)` index serves `col ~* '?'` and `col LIKE '%?%'`, but not `lower(col) LIKE lower('%?%')`: measured on Postgres 18.4 over 100k rows, `contains` went from a 0.9 ms bitmap index scan to a 22 ms sequential scan. Index the folded expression instead, `CREATE INDEX ON "user" USING gin (lower(path) gin_trgm_ops)`, or list the column in `caseSensitive`.
:::

The value is matched **literally**: `%`, `_` and the escape character itself are escaped into the pattern, so `contains(field, '100%')` binds `'%100!%%'` and matches the literal percent sign. `[` is escaped on the `mssql` preset only, where it opens a character range (`likeBracketWildcard`); escaping it elsewhere would make Oracle raise ORA-01424, since Oracle accepts an escape character only before `%`, `_` or itself. Only the `regex` operator interprets its `RegExp` or string value as a pattern. A JavaScript `RegExp` contributes its `source` and `ignoreCase` flag; a string is passed through unchanged so the selected database regex engine owns its syntax and validation.

The negations match rows whose column is `NULL` (complement law, see above).

::: warning The escape character is `!`, not a backslash
Every emitted `LIKE` carries `ESCAPE '!'` (exported as `LIKE_ESCAPE_CHARACTER`). A backslash cannot be spelled statically: MySQL rejects `escape '\'` as a syntax error (ERROR 1064) under the default `sql_mode`, and rejects `escape '\\'` under `NO_BACKSLASH_ESCAPES`, so no single backslash spelling parses on both. `!` is never a `LIKE` metacharacter and was measured equivalent on Postgres, MySQL (both `sql_mode`s) and SQLite.
:::

### Case sensitivity

String equality (`eq` / `ne` / `in` / `nin`) and the anchored operators (`contains` / `startsWith` / `endsWith` and their negations) match [case-insensitively by default](/guide/filters#case-sensitivity). On dialects whose comparison is case-sensitive, both sides fold through a dialect callback: `caseFold` for equality, `caseFoldLike` for the `LIKE` comparisons.

| Filter | pg / oracle | sqlite | mysql / mssql |
|---|---|---|---|
| `eq(field, 'a')` | `lower(field) = lower(?)` | `lower(field) = lower(?)` | `field = ?` |
| `in(field, ['a', 1])` | `lower(field) IN (lower(?), ?)` | `lower(field) IN (lower(?), ?)` | `field IN (?, ?)` |
| `startsWith(field, 'a')` | `lower(field) LIKE lower(?) ESCAPE '!'` | `field LIKE ? ESCAPE '!'` | `field LIKE ? ESCAPE '!'` |

The `mysql` and `mssql` presets set `caseFold` to identity: their default collations (`*_ci`) already compare case-insensitively, and skipping `lower()` keeps plain indexes usable. The `sqlite` preset goes one step finer and sets only `caseFoldLike` to identity, because SQLite's `LIKE` is already ASCII-case-insensitive while its `=` is not: folding the `LIKE` would buy nothing semantically (`lower()` is ASCII-only there too) and would cost the prefix optimisation, which needs an index whose collation matches the comparison (`NOCASE` under the default `case_sensitive_like`). `caseFoldLike` defaults to `caseFold` when a dialect omits it.

Fields opted out via the top-level `caseSensitive` execute option render unfolded on every dialect, for both folds (`true` opts every field out). Where the dialect skips a fold anyway, the opt-out has nothing left to switch off: on MySQL and MSSQL for both families, and on SQLite for the anchored operators, matching stays collation-governed.

```typescript
adapter.execute(query, { caseSensitive: ['id'] });
```

::: tip Indexing folded columns on Postgres
The two families need different indexes, because an operator class that serves `=` does not serve a prefix `LIKE` under a non-`C` collation:

```sql
-- serves lower(name) = lower($1)
CREATE INDEX ON "user" (lower(name));
-- serves lower(path) LIKE lower($1) with a literal prefix
CREATE INDEX ON "user" (lower(path) text_pattern_ops);
-- serves path LIKE $1 when the column is listed in caseSensitive
CREATE INDEX ON "user" (path text_pattern_ops);
```

Measured on Postgres 18.4: a default `en_US.utf8` btree serves none of these forms, and the case-insensitive spellings the adapter does *not* emit (`col ~* '^sales/'`, `col ILIKE 'sales/%'`) both produced a Seq Scan, which is why the fold is expressed as `lower(...)` on both sides instead. Only `startsWith` gains anything either way: `%foo%` and `%foo` patterns are full scans regardless.
:::

Equality folds only for string filter values; the anchored operators stringify their value first, so their fold is decided by the column alone. Backends with column metadata can exempt whole columns by overriding `isCaseFoldable(field)` on the filters adapter (default: `true`); the [TypeORM adapter](/packages/adapter-typeorm) uses it to fold only string-typed columns, for `LIKE` as well as `=`. A `citext` column is deliberately not folded there: its own operators already compare case-insensitively, and folding would discard its index.

::: warning MySQL folds accents too, and now does so for the anchored operators
Under `utf8mb4_0900_ai_ci` (the MySQL 8+/9 default), `LIKE` is accent-insensitive as well as case-insensitive, while `REGEXP` is neither: `'APFEL' LIKE 'ä%'` is `1`, but `'APFEL' REGEXP '^ä'` is `0`. Rendering the anchored operators as `LIKE` therefore changes MySQL **result sets**, not only query plans: `startsWith('name', 'ä')` now matches `APFEL` there. This is the same behaviour `eq` has always had on MySQL (the preset's `caseFold` is identity for the same collation reason). Use a `*_as_cs` collation on the column when accent and case exactness matter.
:::

### ITSELF (element-level conditions)

The [`ITSELF` marker](/guide/filters#operators) (an `elemMatch` interior condition on the array element itself, produced e.g. by the mongo parser's element-level `$elemMatch` and `$all`) has no SQL rendering: `elemMatch` maps to a relation join, and a joined row is not a scalar column. Both `@rapiq/adapter-sql` and `@rapiq/adapter-typeorm` throw a typed `AdapterError` (`ErrorCode.FEATURE_UNSUPPORTED`). Dialect-level JSON-array support (`json_each` / `unnest`) may lift this later; evaluate such filters with [`@rapiq/adapter-memory`](/packages/adapter-memory) in the meantime.

### size (array length)

The [`size` operator](/guide/filters#operators) has no SQL rendering either: an array-length check needs per-dialect JSON-array support (`json_array_length` on Postgres/SQLite, `JSON_LENGTH` on MySQL, `cardinality` for Postgres arrays). Both `@rapiq/adapter-sql` and `@rapiq/adapter-typeorm` throw a typed `AdapterError` (`ErrorCode.FEATURE_UNSUPPORTED`); evaluate such filters with [`@rapiq/adapter-memory`](/packages/adapter-memory) in the meantime.

## Field visibility gates

A schema's `fields` [validate hook](/guide/schemas#condition-verdicts) may gate a column with a condition, meaning *visible only on rows satisfying it*. The rendered SQL cannot express that: a selection stays a bare escaped column, so the column is projected for **every** row and the gate has to be enforced on the fetched rows.

The gate is compiled from the same AST the adapter walks, so the helper that applies it lives in [`@rapiq/adapter-memory`](/packages/adapter-memory), the package that evaluates conditions against plain objects. Install it alongside this one when a schema gates a field:

```typescript
import { applyFieldConditions } from '@rapiq/adapter-memory';

const fragments = adapter.execute(query);
const rows = await driver.query(assemble(fragments));

const output = applyFieldConditions(query.fields, rows);
```

`compileFieldConditions(query.fields)` is the single-record form: it compiles the gates once into a reusable `(record) => redacted` function. Skipping this step fails open: consumers receive the gated column unredacted.

## Key-value tables

`keyValueSources` serves keys from `(name, value)` rows of a side table: names of the root, or of a [joined relation](#key-value-names-of-joined-relations), from a table mounted with `flatKeyValueMount()`, and the `<relation>.<key>` keys of a [key-value relation](#key-value-relations) from one mounted with `nestedKeyValueMount()`. The descriptor is the `SqlKeyValueSource` type: the typeorm `TypeormKeyValueSource` descriptor with `table` (a name, or a `schema.table` pair split on `.`) in place of `target`. A table name containing a literal dot cannot be expressed. Properties are database column names here (the [TypeORM adapter](/packages/adapter-typeorm#key-value-table-fields) refuses a dotted `foreignKey`, `keyColumn` or `valueColumn`), and `flatKeyValueMount(names)` (exported from `@rapiq/core`) mounts each stored key as a flat property:

```typescript
import { eq, flatKeyValueMount } from '@rapiq/core';
import { Adapter, pg } from '@rapiq/adapter-sql';

const adapter = new Adapter({
    ...pg,
    rootAlias: 'provider',
    keyValueSources: [{
        table: 'provider_attribute',
        foreignKey: 'provider_id',
        parentKey: 'id',
        condition: eq('kind', 'internal'),
        mount: flatKeyValueMount(['clientId', 'tokenUrl']),
        decode: (row) => row.value,
        // a parser coerces a numeric-looking value: compare its text.
        encode: (operand) => (operand === null || typeof operand === 'object' ?
            undefined :
            { value: String(operand) }),
    }],
});

const fragments = adapter.execute(query);
```

A filter on a served key becomes a correlated `EXISTS` in `where` (operators `eq`, `ne`, `in`, `nin`, `null`, `not-null`; anything else is refused with `operatorUnsupported`). A [field visibility gate](#field-visibility-gates) whose condition reads a served key is refused with `featureUnsupported('fields:condition-key-value')`, whether or not the key is selected too: the gate runs against the fetched row, which never carries it. A sort on a served key is refused with `featureUnsupported('sorts:key-value')`; a group or an aggregate over one with `featureUnsupported('groups:key-value')` / `featureUnsupported('aggregates:key-value')`. Filtering a served key requires `rootAlias`; without it `featureUnsupported('filters:key-value-without-root-alias')` is thrown. A served name inside an `elemMatch` interior (for example `elemMatch('users', eq('locale', 'de'))` while a table serves `users.locale`) is refused with `featureUnsupported('filters:key-value-elem-match')`: the interior binds every condition to one element, which a correlated `EXISTS` per name cannot express. A served key in `fields` is not a column of `columns`: it is read through `fragments.keyValueStatements`. A query without `fields` loads every name in `mount.names`; a fieldset that includes only columns, or that excludes every served name, loads nothing. A name two tables serve, or a served name `assertNoOverlap` finds among the entity's own keys, is a configuration fault: `featureUnsupported('key-value:overlap')`.

::: warning Gate secrets, in fields and in filters
A request without a `fields` parameter selects the schema's `fields.default`, or the whole allow-list when there is none. The `validate` / `validateMany` hooks judge that expansion like a requested fieldset, so a hook that denies a served secret keeps it unloaded for every request. Without a hook, a secret listed in `fields.allowed` loads for any request that omits `fields`: declare a `fields.default` that leaves it out. A served name allowed in `filters` can be probed by equality like any column.
:::

`fragments.keyValueStatements` exists only when `keyValueSources` is configured. Each `KeyValueStatement` is one follow-up read for a page of records:

```typescript
const records = await driver.query(assemble(fragments));

for (const load of fragments.keyValueStatements ?? []) {
    const { sql, params } = load.build(load.parentIds(records));
    await load.merge(records, await driver.query(sql, params));
}
```

`scope` names the records a statement serves: `''` for the root, or the relation path of a [joined relation](#key-value-names-of-joined-relations). `parentIds(records)` takes the root records and answers the distinct parent ids of the scope's records (null and undefined skipped), so a statement of a relation never binds root ids. `build(parentIds)` returns the statement and its parameters, `merge(records, rows)` takes the root records too, decodes the rows and mounts them on the scope's records (a requested name without a row mounts `null`). `merge` returns `void | Promise<void>`: a Promise only when a [key-value relation's key gate](#key-value-relations) answers asynchronously, so await it before reading the records. A parent key the adapter appended to `columns` only for the loads stays on the records until the last load of the execute has merged, in whatever order the loads run, so each `build` can read it; that last merge removes it. The descriptor's `condition` and the `condition` an `encode` result carries are ordinary rapiq conditions (`eq`, `inArray`, `and`, `eq(column, null)`, ...) whose fields are columns of the side table; they render through the same plan rules as a filter (a `null` equality as `is null`, negation as the null-inclusive complement), in the loads and in the filters alike. They are server-authored (a partition or a type tag), so they always compare case-sensitively, whatever the execute's `caseSensitive`: `"kind" = ?`, never `lower("kind")`, so the side table's `(kind, name, fk)` key can serve the correlation. Only the comparison of a served key's value follows the fold policy. A served name inside them is a side-table column, never another key-value lookup. The caller runs the statements itself; [`@rapiq/adapter-typeorm`](/packages/adapter-typeorm#key-value-table-fields) does it through `hydrate()`. `build` binds every given parent id in one `IN` list: fine for a paginated read, while an unpaginated read on a driver with a bind-parameter limit (mssql allows 2100) should paginate.

The registry behind this (the `IKeyValueSourceRegistry` contract and its `KeyValueSourceRegistry` implementation, `KeyValueRowReader`, `KeyValueSelection`, `KeyValueSelectField`, `KeyValueResolved`, the load rules `selectKeyValueLoads()` and the usage refusals `assertKeyValueUsage()`, all exported from `@rapiq/core`, `KeyValueSelectionPlan`, the backend-neutral loaders `createKeyValueLoaders()` / `KeyValueLoader` / `KeyValueAppendedKey` behind both `fragments.keyValueStatements` and the TypeORM `hydrate()`, and the sub-adapter methods `setKeyValueSourceRegistry`, `getKeyValueFields`, `planKeyValueSelections`, `getIncludedPaths`, `resolveKeyValue`, `buildKeyValueSubquery` and `createKeyValueTableAdapter`) is for adapter authors. It is marked `@experimental` and may change in a minor release; the descriptor, `flatKeyValueMount()` and `fragments.keyValueStatements` are the stable surface.

### Key-value names of joined relations

`paths` on a descriptor lists the relation paths whose records own its rows (dotted for a deeper one: `session.user`; `''` for the query root; default `['']`, the root only): `user.locale` resolves to the name `locale` of the table with `paths: ['user']`. Only the last segment is the name; everything before it is the relation path. One descriptor serves every path it lists (`paths: ['', 'user', 'session.user']`). A served name of one scope never captures a dotted key of another, two tables serving one name at a path they both list are refused with `featureUnsupported('key-value:overlap')`, and only a flat mount can serve a joined relation: a [key-value relation](#key-value-relations) stays a root relation.

```typescript
const adapter = new Adapter({
    ...pg,
    rootAlias: 'user_role',
    keyValueSources: [{
        table: 'user_settings',
        paths: ['user'],
        foreignKey: 'user_id',
        mount: flatKeyValueMount(['locale']),
        decode: (row) => row.value,
        encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
    }],
});
```

A filter on `user.locale` renders as the same correlated `EXISTS` as at the root, correlated on the relation's join alias (`"r4_user"."id"`) and registering the join like any relation field; across a to-many relation it holds for any element. The refusals (sorts, groups, aggregates, field gates, `elemMatch` interiors) are the root's.

An included relation loads every served name of its tables, a fieldset of it (`fields[user]=locale`) only the named ones, and exclusions subtract; a relation joined only for a filter loads nothing. When the relation's selection is narrowed (a served name of it requested, or a column of it picked) and lacks the relation's parent key, `<relationAlias>.<parentKey>` is appended to `columns`; the last merge strips it from the relation's records again.

For such a statement the caller assembles the root records with each related row nested under its relation property name, as an ORM hydrates them: `{ id: 1, user: { id: 7 } }`, an array for a to-many relation (`users: [{ id: 7 }, { id: 8 }]`), `null` or absent for a missing one, at any depth (`session.user`). The parent key lives on the nested record under the property name `parentKey` (default `id`). `parentIds` and `merge` walk that path from the root records; a missing relation mounts nothing.

### Key-value relations

`nestedKeyValueMount(relation)` (exported from `@rapiq/core`) mounts the stored keys as a map under a root [key-value relation](/guide/relations#key-value-relations): `attributes.<key>` resolves to the stored key `<key>`, dots kept, and `apply` sets `entity.attributes` to the map. `relation` must be a non-empty, undotted root relation, otherwise `featureUnsupported('key-value:nested-relation')` is thrown. A nested mount overlapping a flat name or another nested mount is a `key-value:overlap` fault.

The relation is served entirely by the table and is never joined, in record reads and grouped reads alike; the relations sub-adapter's `getKeyValueRelations()` (experimental) lists the included relations a mount serves instead. A hand-built query using `attributes.x` as a relation is refused with `featureUnsupported('relations:key-value-child')`, and one traversing the served relation itself (an array operator such as `elemMatch('attributes', ...)`, which the parsers already refuse) with `featureUnsupported('relations:key-value-join')`: the relation is never joined, so no condition can reference it. An include loads every row of the parent (`names` unset); a fieldset naming keys narrows the load to those keys, while an exclusion-only fieldset (`fields[attributes]=-salary`) loads every row of the parent except the excluded keys. `merge` mounts `{}` for a parent without rows; a requested key without a row is absent.

A whole-map load (`names` unset: an include, or an exclusion-only fieldset) carries the relation's deferred key gate (`Relation.keyValueGate`, bound by the parser from the parent schema's `fields.validate` / `validateMany`; see [gating keys](/guide/relations#gating-keys)). `merge` runs the loaded names through it as `attributes.<key>` and mounts only the kept ones, synchronously for a synchronous gate and through the returned Promise for an async one. A load naming keys was gated at parse time and skips it; a relation without a gate mounts every row. A custom loader gets the same gate, mount and parent-key handling from `createKeyValueLoaders(registry, selections, appended)` (`appended` lists the `{ scope, key }` parent keys added to the selection only for the loads): it restricts `foreignKey` to `loader.parentIds(records)` (root records in, like `merge`), renders `loader.where(scope)` into a `createKeyValueTableAdapter(table)` of its filters adapter, runs the statement and hands the rows to `loader.merge`.

## Grouped queries {#grouped-queries}

`execute()` refuses a query carrying [groups or aggregates](/guide/grouping) (`featureUnsupported('groups')`). `executeGrouped(query)` renders it instead and returns the usual fragments plus `groupBy`:

```typescript
import { Adapter, normalizeGroupedRows, pg } from '@rapiq/adapter-sql';

const adapter = new Adapter({ ...pg, rootAlias: 'event' });
const fragments = adapter.executeGrouped(query);
// group=bucket(createdAt,day),scope&aggregate=count
// {
//     columns: [
//         `to_char(date_trunc('day', "event"."createdAt"), 'YYYY-MM-DD"T"HH24:MI:SS".000Z"') as "createdAt"`,
//         '"event"."scope" as "scope"',
//         'count(*) as "count"',
//     ],
//     groupBy: [`to_char(date_trunc('day', "event"."createdAt"), 'YYYY-MM-DD"T"HH24:MI:SS".000Z"')`, '"event"."scope"'],
//     orderBy: ['"createdAt" ASC', '"scope" ASC'],
//     where, params, limit, offset, relations,
// }

const rows = normalizeGroupedRows(query, await driver.query(assemble(fragments)));
```

Assemble `select <columns> from ... where <where> group by <groupBy> order by <orderBy> limit ... offset ...`. Put `groupBy` into `GROUP BY` as returned: it repeats each group expression instead of referencing the alias, which MSSQL and Oracle require. `groupBy` is empty for an aggregates-only query (one row). The bucket unit is inlined from the closed `hour` / `day` / `month` list and never appears in `params`. `normalizeGroupedRows` keeps only the query's output keys and turns `count` and `sum` into numbers with `Number` ([precision note](/guide/grouping#numbers)). There is no group total: `rows.length === limit` means the series may be truncated.

Buckets come from the optional `DialectOptions.bucket(field, unit, kind)` callback. The `pg`, `mysql` and `sqlite` presets define it; `mssql` and `oracle` do not, so a bucket there raises `featureUnsupported('groups:bucket')`. `kind` is a `TemporalKind` (`'date' | 'datetime' | 'instant'`) taken from `filters.temporalKind(field)`, which defaults to `'datetime'` because standalone SQL has no column metadata. A PostgreSQL `timestamptz` column needs an override returning `'instant'`, or its buckets are cut in the session time zone:

```typescript
const adapter = new Adapter({ ...pg, rootAlias: 'event' });
adapter.filters.temporalKind = (field) => (field === 'createdAt' ? 'instant' : 'datetime');
// to_char(date_trunc('day', "event"."createdAt" at time zone 'UTC'), ...)
```

Returning `undefined` marks a column as not temporal and refuses a bucket on it (`groups:bucket-type`). Likewise `filters.isNumeric(field)`, `true` by default, may be overridden to refuse a `sum` on a non-numeric column (`aggregates:sum-type`) instead of letting the engine fail or coerce. The MySQL (`TIMESTAMP` needs a UTC session `time_zone`) and SQLite (text dates, not epoch numbers) notes of [Buckets are UTC](/guide/grouping#buckets) apply here as well.

Included relations are never joined for a grouped query; `relations` lists only the paths a filter traverses. **The standalone adapter cannot see relation cardinality**: a filter across a to-many relation joins it, and the join repeats each root row per related row, inflating `count` and `sum`. The caller owns the join (render it as a semi-join or `EXISTS`, or keep to-many paths out of a grouped endpoint's `filters.allowed`). [@rapiq/adapter-typeorm](/packages/adapter-typeorm#grouped-queries) reads the metadata and renders such a filter as a correlated `EXISTS` instead.
