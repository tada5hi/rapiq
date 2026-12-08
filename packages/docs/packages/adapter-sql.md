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
//     includes: ['realm'],    // the paths the records hydrate
// }
```

Construct the `Adapter` **per request**: it accumulates per-call state; the shareable, long-lived part is the options object.

`@rapiq/adapter-sql` deliberately stops at fragments: composing the final `SELECT` statement (in particular `FROM`/`JOIN` conditions, which require knowledge of the table layout) is the job of the caller or a backend adapter. That's exactly what [`@rapiq/adapter-typeorm`](/packages/adapter-typeorm) does for TypeORM.

::: warning Alias convention
Fragments reference joined columns through the exported `buildRelationAlias(path)` derivation. It length-prefixes every path segment (`realm` → `r5_realm`, `role.realm` → `r4_role_5_realm`), so `role_realm` and `role.realm` cannot collapse onto one alias. Use the same helper when rendering `JOIN` clauses from `relations`, or inject one convention through the `relationAlias` adapter option. Keep a custom derivation collision-free and within your database's identifier length limit.
:::

### Dotted paths & relations

A dotted field path (`realm.name`) references a joined relation by default: the prefix registers with the relations adapter and the fragment renders against the derived join alias. Backends where a dotted prefix is not necessarily a relation override `isRelationPath(path)` on the relations adapter (default: `true`); segments only count as a relation path while the hook confirms them, and the remainder stays part of the column name, rendered against the parent alias (the root alias, or the last confirmed relation's join alias). The [TypeORM adapter](/packages/adapter-typeorm) implements the hook via entity metadata so [embedded column paths](/packages/adapter-typeorm#embedded-columns) such as `profile.firstName` don't produce a bogus join.

A field naming a relation itself (`fields: ['realm']`) reads the whole relation, as in every other adapter: plain SQL knows no columns, so it tells such a field from a column through the `schema` and `registry` options (a relation the schema of its records declares in `relations` or `schemaMapping`); without them every undotted field is a column. The relation is joined, listed in `includes` and no column of it stays in `columns`, even one the fieldset picks besides. `includes` holds the query's includes and those relations: read every column of a path in it that has no column of its own in `columns`. A fieldset naming relations only (`fields: ['realm']`) would leave the root without a column, which reads every column, and plain SQL knows no primary key to narrow it to, so it is refused with `featureUnsupported('fields:relation-only')`: pick a column of the root next to it.

### Column names

Fragments name a column by its property name. When the database names it differently (`createdAt` stored as `created_at`), override `resolveFieldName(name, relationPath?)` on the fields, filters and sorts adapters: it receives the property path after the relation path (the last segment, or a dotted path such as `profile.firstName` when its prefix is no relation, see [dotted paths](#dotted-paths-relations)) and the relation path, if any, and returns the column. The default is the identity. A mapped selection column is aliased to its property name (`"user"."created_at" as "createdAt"`), so the columns the adapter selects keep the names an unmapped column gives them and [key resolvers](#key-value-tables) read them by property name; `WHERE` and `ORDER BY` reference the column itself.

A level read without a fieldset leaves `columns` without a column of it: the caller reads its own columns, under the names the database gives them. A key load there that reads a mapped column (a `requires` or `reference` the hook maps) would read nothing, so `execute()` refuses it with `featureUnsupported('key-load:mapped-column')`: pick the columns with a fieldset. Without `rootAlias` a selection column is unqualified, and an unqualified `ORDER BY` name resolves to an output alias first: a sort column named like the alias of another selected column (`first` and `second` mapped onto each other, say) would order by that column, so it is refused with `featureUnsupported('sorts:alias-shadow')`. Set `rootAlias` to qualify the columns.

Wire the subclasses into the root adapter by subclassing `Adapter` and overriding its factories:

```typescript
import type {
    FieldsContainerOptions, FiltersContainerOptions, RelationsAdapter, SortsContainerOptions,
} from '@rapiq/adapter-sql';
import {
    Adapter, FieldsAdapter, FiltersAdapter, SortsAdapter, pg,
} from '@rapiq/adapter-sql';

const toColumn = (name: string) => name.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);

class SnakeFieldsAdapter extends FieldsAdapter {
    override resolveFieldName(name: string) { return toColumn(name); }
}

class SnakeFiltersAdapter extends FiltersAdapter {
    override resolveFieldName(name: string) { return toColumn(name); }
}

class SnakeSortsAdapter extends SortsAdapter {
    override resolveFieldName(name: string) { return toColumn(name); }
}

class SnakeAdapter extends Adapter {
    protected override createFieldsAdapter(relations: RelationsAdapter, options: FieldsContainerOptions) {
        return new SnakeFieldsAdapter(relations, options);
    }

    protected override createFiltersAdapter(relations: RelationsAdapter, options: FiltersContainerOptions) {
        return new SnakeFiltersAdapter(relations, options);
    }

    protected override createSortsAdapter(relations: RelationsAdapter, options: SortsContainerOptions) {
        return new SnakeSortsAdapter(relations, options);
    }
}

const adapter = new SnakeAdapter({ ...pg, rootAlias: 'user' });
```

The filters adapter builds its nested groups through `child()`, which constructs the subclass with the `(relations, options)` arguments; a subclass with another constructor overrides `child()` and `createDetached()` too. The [TypeORM adapter](/packages/adapter-typeorm) maps names in its filters adapter only: TypeORM resolves the property paths of its selection and ordering itself.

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

## Field conditions {#field-visibility-gates}

A schema's `fields` [validate hook](/guide/schemas#condition-verdicts) may answer for a column with a condition, meaning *visible only on rows satisfying it*. The rendered SQL cannot express that: a selection stays a bare escaped column, so the column is projected for **every** row and the condition has to be applied to the fetched rows.

The condition is compiled from the same AST the adapter walks, so the helper that applies it lives in [`@rapiq/adapter-memory`](/packages/adapter-memory), the package that evaluates conditions against plain objects. Install it alongside this one when a schema puts a condition on a field:

```typescript
import { applyFieldConditions } from '@rapiq/adapter-memory';

const fragments = adapter.execute(query);
const rows = await driver.query(assemble(fragments));

const output = applyFieldConditions(query.fields, rows);
```

`compileFieldConditions(query.fields)` is the single-record form: it compiles the conditions once into a reusable `(record) => redacted` function, and `redactFieldConditions(query.fields, rows)` redacts the rows in place. Skipping this step fails open: consumers receive the column unredacted on every row. The pass needs the columns the conditions read, so `columns` holds them even when the fieldset does not pick them: the records you assemble from the rows carry them too, and since this package neither fetches nor assembles the records (and leaves the loads of `fragments.loads` to you), it has no `complete()` of the ORM adapters; leave those columns out of a response yourself.

## Key resolvers {#key-value-tables}

A key that is no column of the record is served by a [key resolver](/guide/key-resolvers), registered by schema name (`defineKeyResolvers()`) and passed as `keyResolvers` (to the adapter, or to one `execute()` / `executeGrouped()`, added after the adapter's), next to the generic resolvers (`defineComputedKey()`, `defineRemoteKey()`), which a schema may also declare itself (`defineSchema({ keyResolvers })`). The `schema` option names the schema of the root records (a name or a schema object) and `registry` the registry of their relations; a read with key resolvers but no `schema` is refused (`key-resolver:schema`). An `execute(query, { clear: false })` continues the previous read with its key resolvers and its schema. `keyTableResolver()` serves keys stored as `(name, value)` rows of a side table: the flat names `keys` (`locale`), or every key below a wildcard `prefix` (`attributes` for an `'attributes.*'` allow-list entry, mounted as a map). Properties are database column names (`foreignKey`, `keyColumn` default `name`, `valueColumn` default `value`, `filterColumn` default the value column, the fields of `condition`); `table` is a name, or a `schema.table` pair split on `.`, so a table name containing a literal dot cannot be expressed.

```typescript
import { defineKeyResolvers, eq } from '@rapiq/core';
import { Adapter, keyTableResolver, pg } from '@rapiq/adapter-sql';

const adapter = new Adapter({
    ...pg,
    rootAlias: 'user',
    // the keys of every user: the root users and the users joined as `manager`
    keyResolvers: defineKeyResolvers({
        user: [
            keyTableResolver({
                table: 'user_settings',
                foreignKey: 'user_id',
                keys: ['locale', 'colorMode'],
                condition: eq('kind', 'ui'),
            }),
            keyTableResolver({
                table: 'user_attributes',
                foreignKey: 'user_id',
                prefix: 'attributes',
            }),
        ],
    }),
    schema: 'user',
    registry,
});
```

| Option | Meaning |
|---|---|
| `keys` / `prefix` | exactly one: the flat names served (each one undotted free-form key), or the wildcard prefix whose keys are served (dots included: `attributes.app.theme` is the key `app.theme`); anything else is refused when the resolver is created (`key-value:key`, `key-value:prefix`) |
| `reference` | the property of the records the foreign key references; default `id` |
| `condition` | the condition every row satisfies (`eq('kind', 'ui')`), its fields columns of the side table |
| `filterColumn` | the column a filter compares an operand with; default the value column. Loads, and the null check of a filter, keep reading the value column, so it can be a column derived from the value (a hash an index serves) that `encode` matches. A row whose value is null never matches an operand, whatever its filter column holds. |
| `decode(row)` | the mounted value; default the value column |
| `encode(operand, name)` | the form of a filter operand the filter column holds (the stored value, or its derived form, e.g. a hash, with a separate `filterColumn`), `{ value, condition?, fold? }` or a list of them, or-ed (a row matching any form matches the operand; an empty list refuses it), or `undefined` to refuse it (`keyValueInvalid`); default a string as it is, a finite number, a bigint or a boolean as its string form. `fold: false` compares the operand without a case fold (a case-insensitive collation, the MySQL and MSSQL default, still compares case-insensitively) (otherwise it folds when it was a string, unless the key is `caseSensitive`) |

A key reads in the records of the longest relation path it starts with (`user.locale` on the records of `user`, `attributes.app.theme` on the root), never split at its last dot alone. A filter on a served key becomes a correlated `EXISTS` in `where`, on the root alias or on the alias of the relation path, which is joined (operators `eq`, `ne`, `in`, `nin`, `null`, `not-null`; anything else, a claimed key inside an `elemMatch` interior (`filters:key-resolver-elem-match`) and a filter on a prefix itself (`filters:key-resolver-prefix`) are refused). Filtering a served key of the root requires `rootAlias`; without it `featureUnsupported('filters:key-value-without-root-alias')` is thrown. A sort, a group or an aggregate on a served key is refused with `featureUnsupported('sorts:key-resolver')` / `groups:key-resolver` / `aggregates:key-resolver` (also by `sorts.add()` itself, through the key resolvers of the last read), and a [field condition](#field-visibility-gates) reading one as an operand with `featureUnsupported('fields:condition-key-resolver')`: the condition runs against the fetched row, which never carries it. The refusals of a key the request named (the two filter refusals, a sort, a group, an aggregate) carry an issue trace at the key, so they are answered with a 400; the condition's refusal carries none, since the condition is the server's own (a 500). Two key table resolvers of one schema serving one name are refused when the adapter is constructed (`featureUnsupported('key-value:overlap')`, the resolvers' `validate` hook); any two resolvers claiming one key are refused when it is read (`key-resolver:overlap`).

A served key in `fields` is not a column of `columns`: it is read through `fragments.loads`, one follow-up read per resolver and relation path:

- Records (the root, or an included relation) read without a fieldset load every name of `keys`.
- A fieldset loads only the names it requests; a fieldset of columns only loads none. A served name of a relation (`user.locale`) loads for that relation even without an include, while a relation joined only for a filter loads nothing.
- Exclusions subtract from the keys a read returns.
- A whole-prefix read (`fields=attributes`, with `'attributes.*'` allowed) fetches every key below the prefix, and `merge` mounts every one but the excluded; a read without a fieldset never loads a prefix. The post-fetch pass hides the keys its [name suffix condition](/guide/fields#wildcards) fails: run `applyFieldConditions` of `@rapiq/adapter-memory` on the merged records whenever `hasFieldConditions(query)`, as for the field conditions.

A load narrows only by the names a read requests (`<key> in (...)`), and `merge` mounts only those exact names, so a case variant a case-insensitive collation returns as well (`DEPARTMENT` for `department`) stays unmounted. A whole-prefix read is never narrowed by its exclusions or its name suffix condition: under a case-insensitive collation or `LIKE`, `not in ('salary')` or `not like 'app.%'` would drop a `SALARY` or `APP.secret` row that the exact, case-sensitive mount and post-fetch pass keep. `merge` subtracts the excluded names instead, and mounts every other row under its own name.

```typescript
const fragments = adapter.execute(query);
const records = await driver.query(assemble(fragments));

for (const load of fragments.loads || []) {
    const referenceIds = load.referenceIds(records);
    let rows;

    if (load.fetch) {
        rows = load.fetch(referenceIds);
    } else {
        const { sql, params } = load.build(referenceIds);

        rows = driver.query(sql, params);
    }

    // the Promise itself: merge drops the appended keys when it rejects
    await load.merge(records, rows);
}
```

`fragments.loads` exists only when `keyResolvers` is configured. Each `SqlLoadStatement` carries its `path` (the relation path whose records it mounts onto, `''` for the root) and `names` (unset for every row). `referenceIds(records)` reads the distinct references of the records at its path reached from the root records (the values of the column the load names in `reference`, the key table's `reference` for a key table; for a custom load naming several columns, one object per distinct combination, the very objects its mount finds through `referenceOf`): for a relation, the caller nests each related record under its relation property (`{ id, user: { id } }`, an array for a to-many relation), as an ORM hydrates them. A statement reads its rows in one of two ways: `build(referenceIds)` returns a statement and its parameters for the caller to run (a key table), `fetch(referenceIds)` reads them itself, answering the rows or a Promise of them (a [remote key](/guide/key-resolvers#remote-keys), or a [custom resolver](/guide/key-resolvers#the-low-level-seam) of a remote source; without references it answers none and never calls the resolver's own `fetch`; a load reading no rows, a computed key, gets a `fetch` answering none; a resolver's `fetch` throwing answers a rejected Promise, so `merge` fails and drops the appended keys). Run the loads one after the other, as above: each reads for the references its records carry once the earlier ones merged. A reference is one value, or for several columns one object per distinct combination, for the whole `fragments` object: every `referenceIds` call answers it and the mount of every record holding it finds it, so the references of further pages may be read before any of them merges, in any order. `merge(records, rows)` takes the rows or a Promise of them, decodes them and mounts them (a requested flat name without a row mounts `null`; a prefix mounts a map, `{}` without rows, a requested key without a row absent). `merge` returns `void | Promise<void>`: a Promise when the rows are one or a custom resolver mounts asynchronously, so await it before the next merge and before reading the records: a merge while an earlier one is unfinished is refused with `featureUnsupported('key-load:overlap')`. A reference, or a column a load `requires`, the adapter appended to `columns` only for the loads is put back onto the records for each mount and removed again after every merge, whether it succeeded or failed (the rows rejecting, a mount throwing or rejecting), so read the references through `referenceIds(records)`, never off the records. A record that a relation path selecting the key on its own also reaches keeps it (one object nested as both `user` and `actor`, the actor's fieldset picking `id`, keeps its `id`). `build` binds every given reference in one `IN` list: fine for a paginated read, while an unpaginated read on a driver with a bind-parameter limit (mssql allows 2100) should paginate.

The resolver's `condition` and the `condition` an `encode` result carries are ordinary rapiq conditions (`eq`, `inArray`, `and`, `eq(column, null)`, ...) whose fields are columns of the side table; they render through the same plan rules as a filter. The resolver's `condition` restricts its rows in the loads and in the filters alike. An `encode` result's `condition` qualifies only the row matching that one filter operand (`eq('valueType', 'boolean')` next to the stored `'true'`) and never restricts a load. Both are server-authored (a partition or a type tag), so they always compare case-sensitively, whatever the execute's `caseSensitive`: `"kind" = ?`, never `lower("kind")`, so the side table's `(kind, name, fk)` key can serve the correlation. Only the comparison of a served key's value follows the fold policy.

A wildcard over a column (`'prefs.*'` for a JSON column `prefs`) needs no resolver to be read whole (`fields=prefs` selects the column), but plain SQL cannot know which columns are maps: a named key below one (`fields=prefs.theme`) renders as a column that does not exist. Serve such keys through a key resolver, or read the map whole.

A custom resolver implements `SqlKeyResolver` (with `SqlKeyContext`, `SqlKeyFragment`, `SqlKeyLoad` and `SqlKeyLoaded`): `condition` answers a condition on the key's records, planned before the filter and rendered like any other, `filter` a fragment, a statement and its parameters (anything else is refused with `filters:key-resolver-fragment`), rendering into `context.filters` (`buildField` registers the join of a relation path, `buildParamPlaceholder` and `buildParamsPlaceholders` continue the numbering, `caseFold` folds an operand), a load reads its rows with `build` or `fetch` (`fetch` wins when it has both) or reads none, and names the columns its mount reads in `requires`. A resolver with neither `condition` nor `filter` serves keys no filter reads (`filters:key-resolver`, a 400). Plain SQL knows no columns, so it cannot refuse a resolver claiming one: keep a custom resolver's keys apart from them. Nor does it know a primary key: when the fieldset narrows a level to keys whose loads select no column of it (a load reading nothing and requiring nothing), `execute()` refuses it with `featureUnsupported('key-load:primary-key')`, since a root without a column of its own reads every column (or, next to the columns of a relation, none of its own) and a relation without one is never joined; let such a load require a column.

`BaseKeyTableResolver`, `isKeyTableResolver` and the sub-adapter methods `setKeyResolverRegistry`, `keyContext` and `planKeyLoads` (with the hooks `readsRelationWhole`, `selectsLoadPath` and `primaryKeyOf`) are for adapter authors and may change in a minor release; the resolver registry and the load set they use (`KeyResolverRegistry`, `KeyLoadSet`) live in [`@rapiq/adapter-kit`](/packages/adapter-kit). `keyTableResolver()` and `fragments.loads` are the stable surface.

Import `KeyClaim` from `@rapiq/core` to pair a requested `SchemaKey` with the resolver serving it and the relation path of its records as `{ key, resolver, path }`.

### A served prefix is no relation {#key-value-relations}

A prefix is read whole through the fieldset, never through an include: `fields=+attributes` adds the map to the default projection, `fields=attributes` reads it alone. An include naming a served key (`include=attributes`, `include=attributes.x`, or `user.attributes` below a relation) is refused with `featureUnsupported('relations:key-resolver')`, traced at the include (a 400). The parsers refuse an include of a [wildcard prefix](/guide/schemas#wildcards) the schema declares, but on a schema without a relations allow-list an include of a flat served name (`include=clientId`), or of a prefix the schema declares no wildcard for, reaches the adapter. A traversal of one (`elemMatch('attributes', ...)` in a hand-built query) is refused too. The former `relations.keyValue` declaration is gone; see the [migration note](/guide/relations#key-value-relations).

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
