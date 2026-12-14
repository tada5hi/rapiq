# Filters

Narrow the collection by conditions on fields: from a simple equality to arbitrary `and`/`or` trees.

| | |
|---|---|
| URL key | `filter` |
| AST nodes | `Filters` (compound `and`/`or`) / `Filter { operator, field, value }` |
| Schema options | `allowed`, `arrays`, `default`, `mapping`, `relations`, `validate` |

## Operators

Every dialect maps onto the same operator set (`FilterFieldOperator`):

| Operator | Meaning | Build key | Helper | Simple wire |
|---|---|---|---|---|
| `EQUAL` | equals | `$eq` / bare scalar | `eq` | `admin`, `1`, `null` |
| `NOT_EQUAL` | not equals | `$ne` | `ne` | `!admin` |
| `LESS_THAN` | `<` | `$lt` | `lt` | `<18` |
| `LESS_THAN_EQUAL` | `<=` | `$lte` | `lte` | `<=18` |
| `GREATER_THAN` | `>` | `$gt` | `gt` | `>18` |
| `GREATER_THAN_EQUAL` | `>=` | `$gte` | `gte` | `>=18` |
| `IN` | in list | `$in` / bare array | `inArray` | `1,2,3` |
| `NOT_IN` | not in list | `$nin` | `nin` | `!1,2,3` |
| `STARTS_WITH` | prefix | `$startsWith` | `startsWith` | `jo~` |
| `NOT_STARTS_WITH` | not prefix | `$notStartsWith` | `notStartsWith` | `!jo~` |
| `ENDS_WITH` | suffix | `$endsWith` | `endsWith` | `~jo` |
| `NOT_ENDS_WITH` | not suffix | `$notEndsWith` | `notEndsWith` | `!~jo` |
| `CONTAINS` | substring | `$contains` | `contains` | `~jo~` |
| `NOT_CONTAINS` | not substring | `$notContains` | `notContains` | `!~jo~` |
| `REGEX` | pattern | `$regex` | `regex` | (none) |
| `MOD` | divisible remainder | `$mod` | `mod` | (none) |
| `SIZE` | array length | `$size` | `size` | (none) |
| `EXISTS` | is not null | `$exists` | `exists` | (none) |
| `ELEM_MATCH` | array element match | `$elemMatch` | `elemMatch` | (none) |

`REGEX`, `MOD` and `EXISTS` have no representation in the URL dialects; they work in code and via the [MongoDB-style parser](/packages/parser-mongo). `ELEM_MATCH` and `SIZE` travel in the [expression dialect](/packages/parser-expression) only.

Backend support varies per [adapter](/guide/executing-queries). `EXISTS` works everywhere. `REGEX` and `MOD` evaluate in [`@rapiq/adapter-memory`](/packages/adapter-memory) and render through [`@rapiq/adapter-sql`](/packages/adapter-sql) / [`@rapiq/adapter-typeorm`](/packages/adapter-typeorm), each gated by a per-dialect callback (`regex` needs a regex-capable dialect, so the mssql and sqlite presets throw a typed error instead; `mod` needs a modulo spelling, which every shipped preset has, pg/mysql/sqlite/oracle via `MOD()` and mssql via the `%` operator, with [one caveat for SQLite builds](/packages/adapter-sql#dialects)). [`@rapiq/adapter-prisma`](/packages/adapter-prisma) and [`@rapiq/adapter-drizzle`](/packages/adapter-drizzle) raise a typed `AdapterError` (`FEATURE_UNSUPPORTED`) for `regex`, `mod`, `size`, the `ITSELF` marker and `elemMatch` on a to-one relation instead of approximating; see the limitations section of each package page. Before accepting `regex` from untrusted input, read the [trust model](#regex-trust-model) below.

`SIZE` matches arrays with exactly the given number of elements (a non-negative integer); missing or non-array values never match, and there is no negated leaf twin (`not(size(…))` stays a [negated group](#negation)). It evaluates in [`@rapiq/adapter-memory`](/packages/adapter-memory) only: the SQL adapters throw a typed `featureUnsupported` until dialect-level JSON-array support lands, and the prisma/drizzle serializers have no array-length filter to target.

Inside an `elemMatch` interior, the reserved `ITSELF` marker (wire spelling `$this`) may take the field position of a condition to address the array element itself: `elemMatch('scores', gt(ITSELF, 5))` matches when some score is greater than five. `@rapiq/adapter-memory` evaluates it element-wise; every other adapter throws a typed `featureUnsupported` (for the SQL adapters a joined relation row is not a scalar column, and prisma/drizzle cannot address the element itself). Anywhere outside an `elemMatch` interior the marker is a typed error.

## On the wire (expression dialect)

The URL codec writes one expression by default, preserving compound structure and repeated fields:

```txt
codec=url-expression&filter=and(gte(age,'18'),or(eq(status,'active'),eq(status,'pending')))
```

Most function names match the condition helpers in the table above; `in` keeps its wire spelling (`inArray` is only the code helper name). The negated leaf operators are the exception: `nin` has its own keyword, but `ne`, `notContains`, `notStartsWith` and `notEndsWith` are not expression keywords. On the wire they are spelled `not(...)` around the positive form, e.g. `not(eq(name,'John'))` for `ne`; decoding normalizes such a single twin-able leaf back to its negated twin (see [Negation](#negation)). Values are single-quoted; quote characters escape by doubling (`'it''s'`). Quoting does not make a value a string: the scalar grammar applies to the quoted content (`eq(age,'18')` decodes the number `18`, `eq(name,'null')` an `IS NULL` check), unless the field has a [declared type](#field-types): then the quoted content goes to the type's cast as text (verbatim for a plain `string` and a `json` field, trimmed for any other type). A `json` field reads its content with `deserialize`, so a string that reads as another value is quoted as JSON inside the quotes: `eq(payload,'"7"')` is the string `'7'`, `eq(payload,'7')` the number `7`. The bare `null` literal (`eq(email,null)`) is always null.

### Field types {#field-types}

Without a declared type, the URL dialects guess: a value that reads as a scalar is coerced on decode (`007` becomes the number `7`, `true`/`false` a boolean, `null` null). A schema that declares a [`types`](/guide/schemas#field-types) entry for a field replaces the guess: the dialect hands the raw text to one cast step, which **casts the value or refuses it**, identically in the simple, expression and MongoDB-style dialects and in both schema-aware encoders. Types apply only to a parse or encode that supplies a schema, or to a filters parse given [`types` alone](#types-without-a-schema); a schemaless decode keeps the guessing, unless it passes [`coerce: false`](/guide/wire#typed-receiver), which keeps the text of every untyped field.

```typescript
const runSchema = defineSchema<Run>({
    name: 'run',
    filters: { allowed: ['agent', 'realmId', 'attempts', 'createdAt'] },
    types: {
        agent: 'string',
        realmId: { type: 'string', format: 'uuid' },
        attempts: 'integer',
        createdAt: 'date',
    },
});
```

| Type | Casts | Refuses |
|---|---|---|
| `string` | any scalar to its text (`007` stays `'007'`) | object or array values |
| `{ type: 'string', format: 'date' }` | a bare calendar date (`2024-01-01`), kept as written, so a date column matches that day in every time zone | a timestamp, a `Date`, text that is no date |
| `{ type: 'string', format: 'date-time' }` | a timestamp or a `Date` to its UTC ISO string (`toISOString()`, keeping fractional seconds past milliseconds as written); the value stays a string | a bare date, text that is no timestamp, a non-string value other than a `Date` (an epoch number) |
| `{ type: 'string', format: 'uuid' }` | any spelling Postgres reads (hyphen-less, braced, upper case) to the canonical lowercase hyphenated form | text that is no uuid |
| `{ type: 'string', enum: [...] }` | a member, case-folded unless the field is listed in `filters.caseSensitive`, cast to the member's own spelling | a non-member |
| `number` | numeric text, a number or a `BigInt` to a number (past 2^53 the nearest double) | non-numeric text, a non-finite result |
| `integer` | as `number`, and the result must be a safe integer | non-integers, unsafe magnitudes |
| `{ type: 'number' \| 'integer', enum: [...] }` | a member, by value | a non-member |
| `bigint` | integer text, a safe integer or a `BigInt` to a `BigInt`, keeping every digit past 2^53 (`'9007199254740993'`), so a 64-bit id matches its own row | decimals, exponents, values outside the signed 64-bit range, a number past the safe integer range (it has already lost digits) |
| `boolean` | `true`/`false` (case-insensitive), JSON booleans | anything else |
| `date` | a `Date` as given, an ISO timestamp (offset applied, a zone-less one UTC) or a bare date (UTC midnight) to a `Date` | text that is no date, digits past milliseconds (unless all zeros: a `Date` cannot hold them), an epoch number |
| `json` | a string read with `deserialize` (destr): `'7'` is `7`, `'true'` is `true`, `'"7"'` the string `'7'`, text that is no JSON (`John`) stays as written; a non-string, and any value of the mongo dialect, passes as given | `undefined`, a non-finite number, an object or an array (in equality, ordering and membership) |

Membership lists (`in`, `nin`) cast each element. An empty value reaching the cast (the bracket dialect drops it earlier) stays `''` on a plain `string` field, on an enum holding `''` and on a `json` field; any other type refuses it (`FILTER_VALUE_TYPE_INVALID`). The wildcard and exact-entry rules for finding a field's type are on the [schema page](/guide/schemas#field-types).

#### Operators per type

An operator the type does not fit is refused, not rendered:

| Operators | Allowed on |
|---|---|
| `eq`, `ne`, `in`, `nin`, `exists` | every type |
| `gt`, `gte`, `lt`, `lte` | `string` (every format, an enum), `number`, `integer` (an enum of either), `bigint`, `date` (not `boolean`, `json`) |
| `startsWith`, `endsWith`, `contains`, `regex` and their negations | a plain `string`, `format: 'uuid'`, a string enum; the operand stays text and is never cast |
| `mod` | a plain `number`, `integer` |
| `size`, `elemMatch` | an untyped or `json` key |

#### Null

A null check is never cast or refused, not even as a member of a list, so a type never forbids it:

```
filter=or(eq(realmId,'4f2b8c1e-0d7a-4a43-9b8e-5a1c2d3e4f50'),eq(realmId,null))
```

- The expression dialect's bare `null` literal is null for every type. A quoted `'null'` on a typed field is the text `null`, so it is cast (kept on a `string` field, refused on, e.g., a `uuid` format field).
- The bracket dialect reads `null` (any case) as a null check on every field, a `string` field included: `filter[name]=null` is `eq(name, null)`, `filter[name]=!null` is `ne(name, null)`. The text `'null'` of a typed field is therefore not expressible there, and the simple encoder throws a typed `AdapterError` (`filters:value:null-text`) for `eq(name, 'null')` instead of emitting text that decodes as a null check. Use the expression dialect (`eq(name,'null')`) for that text.

| Input | Untyped | `string` field |
|---|---|---|
| `filter[agent]=007` | `eq(agent, 7)` | `eq(agent, '007')` |
| `filter[agent]=null` | `eq(agent, null)` | `eq(agent, null)` |
| `filter[agent]=007,true` | `inArray(agent, [7, true])` | `inArray(agent, ['007', 'true'])` |
| `filter=eq(agent,'007')` | `eq(agent, 7)` | `eq(agent, '007')` |
| `filter=eq(agent,null)` | `eq(agent, null)` | `eq(agent, null)` |
| `filter=eq(agent,'null')` | `eq(agent, null)` | `eq(agent, 'null')` |
| `filter=eq(agent,' 7 ')` | `eq(agent, 7)` | `eq(agent, ' 7 ')` |

The marker grammar of the simple dialect still applies (`!007` is `ne`, `>=10` is `gte`, commas split a list); only the value stays text.

#### Refusals

A refused value or operator follows the schema's [throw-or-drop policy](/guide/schemas#failure-behavior-drop-vs-throw), with one difference to other rejected leaves: where the policy drops, the leaf is not removed but replaced by the answer its refused part has. Removing it would widen an `and` (`and(eq(realmId,'not-a-uuid'))` would return every row) and narrow an `or`.

- A value no row can hold matches no row: `eq(age,'abc')` becomes `in(age, [])`. Its complement matches every row: `ne(age,'abc')` and `nin(age, ['abc'])` become `nin(age, [])`.
- A membership list loses only its refused elements: `in(age, [7,'abc'])` reads `in(age, [7])`, `nin(age, [7,'abc'])` reads `nin(age, [7])`.
- An operator the type does not support (`startsWith` on an `integer`) holds for no row, so it becomes `in(field, [])`, and its negated twin (`notStartsWith`) `nin(field, [])`.

The `validate` hooks never see an `in(field, [])` or `nin(field, [])` put in place this way, since the client did not write it; a list that kept some elements is judged as usual. Under `throwOnFailure` a refusal is thrown as an `INPUT_REJECTED` error whose issues carry `FILTER_VALUE_TYPE_INVALID` (`filterValueTypeInvalid`) or `FILTER_OPERATOR_TYPE_INVALID` (`filterOperatorTypeInvalid`), see [Errors](/guide/errors#issue-traces). The cast runs on resolved leaves, before the `validate` hooks, so a hook sees the cast value. For a leaf of a related schema (`owner.name`, the interior of `elemMatch(owner, ...)`), the related schema owns the type; when the root schema does not own the leaf, the strictest policy of the owner and the root wins, so either throwing makes the refusal throw. The element scope of a [JSON array column](#array-columns) is untyped.

#### Types without a schema {#types-without-a-schema}

A schema brings its key rules with it. To apply field types and nothing else, pass `types` to a filters parser in place of `schema`:

```typescript
import { SimpleFiltersParser } from '@rapiq/parser-simple';

new SimpleFiltersParser().parse(
    { agent: '007', other: '007' },
    { types: { agent: 'string', 'attributes.*': 'integer' } },
);
// eq(agent, '007'), eq(other, 7)
```

The map is keyed like `Schema.types` by the full key (the exact entry first, then the longest wildcard), and `schema.types` is accepted as it is. A typed key is cast or refused as above; every other key passes untyped under the key rules a parse without a schema has. `types` together with `schema` throws a `SchemaError` (`SCHEMA_OPTIONS_CONFLICT`). The simple and MongoDB-style filters parsers honor the option. The expression filters parser cannot apply it and throws a `SchemaError` (`SCHEMA_OPTION_UNSUPPORTED`) instead of skipping the check. It is not an option of a whole-query parse. For a stored document, the MongoDB-style parser can also [refuse a converting cast](/packages/parser-mongo#checking-a-stored-document).

The schema-aware encoders read the same declaration and cast with the same function, so `decode(encode(query))` stays exact: the expression encoder writes a typed field's value quoted, and bare values stay a syntax error everywhere. Without a schema the encoders refuse a value the plain decode would read differently. See [Queries over the Wire](/guide/wire#typed-fields). The [MongoDB-style parser](/packages/parser-mongo) takes typed JSON input, which passes through the same cast step.

## Legacy simple input

Keys are field names (or `relation.field` paths); the value string encodes the operator:

```txt
filter[id]=1                  equal
filter[name]=~jo~             contains
filter[age]=>=18              greater than or equal
filter[realm.name]=master     nested field
filter[id]=1,2,3              in list
filter[email]=!null           not null
```

The v2 codec continues to decode this shape for existing clients. Multiple keys combine with **and**. Scalar coercion applies on decode: `'18'` → `18`, `'true'` → `true`, `'null'` → `null` (not for [typed fields](#field-types)). The deprecated simple codec rejects duplicate same-field conditions and compound filters; use the default expression codec whenever a query needs either shape.

::: info Wire strings vs. code
The `!`/`<`/`~` prefixes are the *wire* format. In code, use typed operator objects (`{ age: { $gte: 18 } }`) or condition helpers, never magic strings.
:::

## Building in code

The full grammar is covered in [Building Queries](/guide/building-queries); the short version:

```typescript
import { and, defineQuery, eq, gte, or } from '@rapiq/core';

defineQuery<User>({
    filters: {
        name: 'John',                 // scalar → eq
        'realm.id': [1, null],        // array → in (null is legal)
        age: { $gte: 18, $lt: 65 },   // operator object
    },
});

defineQuery<User>({
    filters: or(gte('age', 18), eq('deleted_at', null)),   // condition trees
});
```

## Requiring an equal value

A sub-resource listing such as `GET /post-tags` often demands `filter[postId]=<slug>`, authorizes the parent first, and then swaps the slug for the resolved id. `@rapiq/core` exports two helpers for that:

```typescript
import { findRequiredEqualValue, replaceRequiredEqualValue } from '@rapiq/core';

const slug = findRequiredEqualValue(query.filters, 'postId');   // 'my-post' | undefined
if (slug === undefined) {
    throw new Error('filter[postId] is required');
}

const post = await findPost(slug);
const filters = replaceRequiredEqualValue(query.filters, 'postId', slug, post.id);
```

- `findRequiredEqualValue(condition, field)` returns the value of the first `eq` leaf on `field` reached through the root or `and` groups. An `or`, a `not` or a custom condition requires nothing and is not entered. The value can be of any type.
- `replaceRequiredEqualValue(condition, field, from, to)` returns the tree (same node kind, value types widened) with every `eq` leaf on `field` whose value strictly equals `from` set to `to`, inside `and`, `or` and `not` groups alike: the slug and the id name the same parent, so `eq(postId, slug) AND (eq(postId, slug) OR eq(featured, true))` becomes `eq(postId, id) AND (eq(postId, id) OR eq(featured, true))` instead of keeping a branch that compares the stored id against the slug. A leaf holding any other value is kept as it is, so in `eq(postId, a) AND eq(postId, b)` only the `a` leaf is rewritten; the result can still match when `to` equals `b`. Other operators (`ne`, `in`, ...) and custom conditions are left alone. `preserved` is kept, untouched nodes are shared by reference, and the input itself is returned when nothing changed.

`eq` is case-insensitive by default (see [Case sensitivity](#case-sensitivity)), so for strings "every match equals the value" holds up to case.

## OR & compound trees

The simple object/wire dialect only expresses flat **and** sets. For `or`, `not` and nested groups:

- **in code**: condition helpers `or(...)`, `and(...)`, `not(...)`, arbitrarily nested;
- **over a URL**: the [expression codec](/packages/codec-url#expression-dialect), `filter=or(gte(age,'18'),eq(status,'active'))`;
- **in a request body**: the [MongoDB-style parser](/packages/parser-mongo), `{ $or: [...] }`.

### Negation

`not(condition)` matches exactly the records its interior does **not** match, the
[complement law](#null-semantics) extended from the negated leaf operators to arbitrary trees:

```typescript
import { and, defineQuery, eq, gt, not } from '@rapiq/core';

defineQuery<User>({
    filters: not(and(eq('status', 'active'), gt('age', 65))),
});
```

Where a negated leaf operator exists, `not` is the same condition (`not(eq(…))` ≡ `ne(…)`);
its value is negating conditions **without** a negated twin: ordering comparisons
(`not(gt(…))`), `size`, `elemMatch` and whole groups. Multiple arguments negate their
conjunction: `not(a, b)` ≡ `not(and(a, b))`.

On the wire, the expression dialect carries it as `filter=not(gt(age,'65'))`; the legacy
simple dialect cannot express it (encoding throws a typed error). SQL adapters render the
negation **null-inclusively** (a `CASE` wrapper collapses SQL's three-valued `UNKNOWN` to
false), so a record with `age = NULL` matches `not(gt('age', 65))` on every backend, the
same verdict `@rapiq/adapter-memory` produces.

## Wildcards {#wildcards}

A [wildcard entry](/guide/schemas#wildcards) (`filters: { allowed: ['id', 'attributes.*'] }`) admits every key below its prefix: `filter[attributes.app.theme]=dark` (or the nested `filter[attributes][app][theme]=dark`) filters on the key `app.theme`, dots included, in all three dialects. The filters `validate` hook sees `field: 'attributes.app.theme'`. The prefix alone (`filter[attributes]=x`) is refused with `keyNotAllowed`, and an array operator on a key below it (`size`, `elemMatch`, `all`) with `keyNotAllowed` too.

### Key-value relations (removed) {#key-value-relations}

`filter[attributes.department]=sales` keeps its spelling: it names a key below a wildcard prefix, judged by the filters hook as `field: 'attributes.department'`. Served by a [key resolver](/guide/key-resolvers), two such filters still match independently, each on its own row. See the [migration note](/guide/relations#key-value-relations).

## Nested fields

`relation.field` keys filter on related records. The relation must be listed in the schema's `filters.relations` (which defaults to `relations.allowed`, the [relations `default`](/guide/relations#default-includes) folded in); it does not have to be requested via [relations](/guide/relations), and an include of another relation does not drop the filter. A relation outside the list is a `keyPathNotAllowed` violation (dropped, or thrown under `throwOnFailure`). Without any list (and no relations `default`, which on its own becomes the allow-list) a relation is permitted only when the schema declares it (in `schemaMapping`) or a `filters.allowed` entry names a path through it (`allowed: ['realm.name']` admits `realm`), and none at all when the schema is [strict](/guide/schemas#strict-mode). A schema registered under the name of an undeclared segment is never reached: `filter[references.client.id]` is a `keyPathNotAllowed` violation when the `references` schema declares no `client` relation. A name the registry cannot resolve is a `keyPathInvalid` parse error. Array operators that target a relation directly (`$size`, `$all`, `$elemMatch` in mongo; `size()`, `elemMatch()` in the expression dialect) are checked against the same list. Their target counts as a relation when the registry resolves it or the schema declares it in `schemaMapping`, `relations.allowed` or `filters.relations`, unless it is listed in `filters.arrays` (see [Array columns](#array-columns)). The field validates against the related schema through [`schemaMapping`](/guide/schemas#the-registry-relations).

### Array columns

An array operator (`size`, `elemMatch`, `all`) on a field that is not a relation targets a JSON array column. `filters.arrays` declares those columns:

```typescript
const postSchema = defineSchema<Post>({
    name: 'post',
    filters: {
        allowed: ['id', 'slug', 'labels'],
        relations: ['postTags'],
        arrays: ['labels'],
    },
});
```

- **Declared:** an array operator may target a relation (checked against `filters.relations`, as above) or a listed column. Any other target, e.g. `elemMatch(id, …)`, is a `keyNotAllowed` violation (dropped, or thrown under `throwOnFailure`; the expression dialect always rejects). `arrays: []` refuses every non-relation target.
- **Undeclared:** every non-relation target is permitted, unless the schema is [strict](/guide/schemas#strict-mode).
- **Collisions:** a listed name is always an array column, never a relation, even when a registered schema shares its name. A JSON column named like a registered schema therefore belongs in `arrays`.
- **Never a relation:** a listed column is no relation, so its relation gating and the relations `validate` hook would not apply to it. Listing a name the schema also declares a relation (in `relations.allowed`, `relations.default`, `filters.relations` or `schemaMapping`) throws a `SchemaError` (code `keyInvalid`) when the schema is defined. With a typed schema, `arrays` admits only keys holding an array of scalars, dates, nested arrays or index-signature records: an array of records with declared keys reads as a to-many relation, so type such a JSON column's element as `Record<string, any>` to list it. [`assertSchemaMatchesEntity`](/packages/adapter-typeorm#validating-schemas-against-entities) and [`assertSchemaMatchesModel`](/packages/adapter-prisma#schema-derivation) report an entry that is a relation or no column of the entity or model.

Where an array operator's interior resolves depends on its target:

- **A registered relation:** the interior is bound to the related schema, and every hop inside it is checked against that schema's policy, exactly like a dotted path.
- **A JSON array column listed in `arrays`:** the interior is an **element scope**. A dotted key inside it, e.g. `elemMatch(labels, eq(meta.kind, 'x'))`, is an opaque path into the array element, checked for identifier validity only (a reserved segment, `__proto__`, `constructor` or `prototype`, is a `keyInvalid` violation in every element scope); it is never resolved against a registered schema or relation, so an interior cannot reach a relation around the schema's `filters.relations`.
- **Any other target:** a declared relation whose schema is not registered (in `relations.allowed`, `filters.relations` or `schemaMapping`), or a column `arrays` does not list (permitted while `arrays` is undeclared). Such a column may be a relation the schema never declared, and the SQL adapters join every dotted interior key from it, so it gets the conservative interior: a single-segment key inside the interior addresses a column of the related row; a dotted key would join on from it, so it is a `keyPathInvalid` violation, the same verdict the dotted path gets at the top level. A nested array operator on a column of that row (`elemMatch(author, size(company, '1'))`) is a `keyPathInvalid` violation too: the row's columns are unknown, so its target may be a relation the backend would join. List a JSON array column in `arrays` to address nested element paths such as `meta.kind`.

A nested interior keeps these rules: an `ITSELF` target (`elemMatch($this, …)`, or mongo's `{ $elemMatch: { $elemMatch: … } }`) stays in the scope it is in, and an element interior never regains dotted access to relations. Without any schema (a schemaless parse) a target still descends into a registered schema by name.

## Null semantics

`null` is a first-class filter value with SQL-consistent behavior across all adapters:

| Filter | Meaning |
|---|---|
| `eq(field, null)` | `field IS NULL` |
| `ne(field, null)` | `field IS NOT NULL` |
| `inArray(field, [a, null])` | `field IN (…) OR field IS NULL` |
| `exists(field)` | `field IS NOT NULL` |

Negated operators (`ne`, `nin`, `notContains`, `notStartsWith`, `notEndsWith`) are **exact complements** of their positive twins: for values that don't name `null` themselves, they also match records where the field is `NULL`/absent, e.g. `ne(field, a)` → `(field <> ? OR field IS NULL)`. When the negated value does name `null`, the complement excludes those records instead: `nin(field, [a, null])` matches neither `a` nor `NULL`/absent, precisely because `inArray(field, [a, null])` matches both.

The same complement law governs [`not(...)`](#negation) over whole trees: `not(c)` selects exactly the records `c` does not, on every backend.

## Date values

The wire is untyped: a date crosses it as a string (`filter[created_at]=>=2026-08-23T00:00:00.000Z`), never as a `Date`. Each adapter reads that operand back into the form its backend compares against, so a date column can join a `filters.allowed` list and a time window is an ordinary range filter:

| Adapter | Binds |
|---|---|
| `@rapiq/adapter-typeorm` | the column's own storage literal: a UTC wall-clock string for a zone-less `datetime`/`timestamp` column, the ISO instant for a `timestamptz`, `YYYY-MM-DD` for a `date` |
| `@rapiq/adapter-prisma`, `@rapiq/adapter-drizzle` | a `Date` instance |
| `@rapiq/adapter-memory` | reads the string as an instant whenever the record value is a `Date` |

Accepted operand forms are an ISO-8601 date (`2026-08-23`) or date-time (`2026-08-23T10:16:44.000Z`, a space in place of the `T` is fine too), an epoch timestamp in milliseconds, and a `Date`. The grammar is matched explicitly rather than handed to `new Date()`, which accepts implementation-defined forms (`August 23, 2026` parses, `2026` silently means January 1st) and rolls a day the calendar does not have into the next month, so `2026-02-30` would quietly select March 2nd. A date-time carrying no offset is read as UTC, not in the server's zone, so one query selects the same rows on every machine.

A value that denotes no instant (`filter[created_at]=yesterday`, `2026-02-30`) is refused with an `AdapterError` carrying `ErrorCode.KEY_VALUE_INVALID` instead of reaching the driver, which answers a malformed client value with a server error. Only the bindings that *know* the field is temporal can refuse: `@rapiq/adapter-typeorm` on a date column, and `@rapiq/adapter-prisma`/`@rapiq/adapter-drizzle` on a field their metadata marks as a date. `@rapiq/adapter-memory` has no such declaration and simply leaves the value unequal and incomparable, and `@rapiq/adapter-sql`'s default `bindValue` passes every operand through untouched.

`@rapiq/adapter-typeorm` refuses the same way on a [`uuid` column](/packages/adapter-typeorm#uuid-columns): an equality, ordering or `in`/`nin` operand that is not a uuid raises `ErrorCode.KEY_VALUE_INVALID` instead of failing the query on Postgres or matching nothing on SQLite and MySQL.

::: warning Zone-less columns are read as UTC
A `datetime`/`timestamp` column stores no offset, so the operand has to be spelled in the same zone the value was written in, and rapiq spells it in UTC.

Binding a `Date` instead is not an alternative: the Postgres and MySQL drivers serialize one in the **host's** local zone, and a zone-less column discards the offset marker, so the same query would select different rows on different machines.

The consequence is worth knowing: TypeORM's SQLite driver writes such a column in UTC unconditionally, but its Postgres and MySQL drivers hand the driver a `Date`, so on a host whose clock is not UTC they write **local** wall clock. Run the application (or the connection) in UTC, which is what a server normally does, or use a zone-aware column type (`timestamptz`). Rows written by a database default such as `now()` are unaffected.
:::

Which fields are temporal comes from the adapter's own knowledge of the backend: TypeORM reads the entity metadata, `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` ask their `metadata` (a `DateTime` field, or a column whose `dataType` is `date`), and `@rapiq/adapter-memory` sees the record value itself. `@rapiq/adapter-sql` emits placeholders and leaves binding to the caller, so it binds operands unchanged; override `bindValue(field, value)` on its filters adapter to hook in a column-type table of your own.

Only equality and ordering operands are read this way. A `contains`/`startsWith` pattern or a `mod` divisor is not a value of the column's domain and passes through untouched.

## Literal text matching

`contains`, `startsWith`, `endsWith` and their negations match literal operands, including `%`, `_`, brackets and backslashes. The adapters escape each backend's pattern syntax. [Prisma with SQLite](/packages/adapter-prisma#literal-anchored-matching) refuses `%` and `_` with a typed `AdapterError` because its filter API cannot express them literally.

Numeric anchored matching uses the column's text representation: `contains('age', '1')` matches `18`. The [TypeORM adapter](/packages/adapter-typeorm) casts known non-string PostgreSQL columns to text for these operators; equality retains numeric comparison. Text formatting for other types remains engine-dependent.

## Case sensitivity

String matching is **case-insensitive by default**, uniformly across every adapter: the same query matches the same records whether it runs on Postgres, MySQL, in memory, or through TypeORM:

- The **equality family** (`eq`, `ne`, `in`, `nin`) compares string values case-insensitively: `eq('name', 'super hero')` matches `Super Hero`. Non-string values (numbers, booleans, dates, `null`) are unaffected.
- The **anchored operators** (`contains`, `startsWith`, `endsWith` and their negations) match case-insensitively as well, and honour the same opt-out.
- **Range comparisons** (`lt`/`lte`/`gt`/`gte`) and `sorts` follow the backend's collation; rapiq does not fold string ordering.

Opt out per field with the `caseSensitive` schema option where exactness matters (identifiers, tokens, enum-like codes):

```typescript
const schema = defineSchema<User>({
    filters: {
        allowed: ['id', 'name'],
        caseSensitive: ['id'],
    },
});
```

The receiving side forwards the list to its adapter:

```typescript
// @rapiq/adapter-sql & @rapiq/adapter-typeorm
adapter.execute(query, { caseSensitive: schema.filters.caseSensitive });

// @rapiq/adapter-memory
applyQuery(query, data, { caseSensitive: schema.filters.caseSensitive });
```

The key is the same on every backend: `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` accept `caseSensitive` in their constructor options, and their `execute()` options take a per-call override of the adapter-level setting.

Passing `caseSensitive: true` instead of a list opts **every** field out of the fold at once: for condition trees whose field keys aren't known upfront, e.g. caller-supplied authorization policies. The collation caveat below applies unchanged: on the MySQL/MSSQL presets matching delegates to the column collation either way, so a `*_ci` collated column still matches case-insensitively.

Under the hood, `@rapiq/adapter-sql` folds both sides of the comparison: `lower(field) = lower(?)` for equality (only when the filter value is a string), and `lower(field) like lower(?) escape '!'` for the anchored operators, which render as `LIKE` on every dialect and stringify their value first. Dialects that already compare case-insensitively skip the fold, so plain indexes stay usable: MySQL and MSSQL for both families (their default `*_ci` collations), and SQLite for `LIKE` only (its `LIKE` is ASCII-case-insensitive, its `=` is not).

On folding dialects, index the shape you actually emit. On Postgres the two families need different indexes, because an operator class that serves `=` does not serve a prefix `LIKE` under a non-`C` collation:

```sql
-- serves lower(name) = lower($1)          (eq / ne / in / nin)
CREATE INDEX ON "user" (lower(name));
-- serves lower(path) LIKE lower($1)       (startsWith, folded)
CREATE INDEX ON "user" (lower(path) text_pattern_ops);
-- serves path LIKE $1                     (startsWith, path listed in caseSensitive)
CREATE INDEX ON "user" (path text_pattern_ops);
```

Measured on Postgres 18.4: a default `en_US.utf8` btree serves none of the `LIKE` forms, and only `startsWith` can use a btree at all. For `contains` and `endsWith` on Postgres, index the folded expression with trigrams:

```sql
CREATE INDEX ON "user" USING gin (lower(name) gin_trgm_ops);
```

A `gin (name gin_trgm_ops)` index without the `lower()` does not serve the folded comparison, so a column that relied on one for `contains` needs the index recreated or the column listed in `caseSensitive`.

The TypeORM adapter goes one step further: it resolves each filtered field against the entity metadata and folds **only string-typed columns**. Numeric, date, uuid or enum columns never pay the `lower()` cost, even when the value arrives as an untyped wire string like `filter[age]=18`.

::: warning Collation wins on MySQL/MSSQL, and on SQLite for `LIKE`
On the MySQL/MSSQL presets, matching delegates to the column collation: `caseSensitive` cannot force exactness onto a `*_ci` collated column. The same holds for the anchored operators on SQLite, whose `LIKE` is ASCII-case-insensitive whatever the option says (its `=`, and therefore the equality family, does honour the opt-out). Use a `*_bin`/`*_cs` collation for such columns, or override `caseFold` with a `lower()`-wrapping implementation (`caseFoldLike`, which governs the `LIKE` comparisons, inherits it unless the dialect sets its own).

MySQL's default `utf8mb4_0900_ai_ci` also folds **accents** for `LIKE`: `'APFEL' LIKE 'ä%'` is `1`. So `startsWith('name', 'ä')` matches `APFEL` on MySQL, and does not on Postgres. A `*_as_cs` collation is the fix where that matters.

Where an engine ignores the opt-out, `@rapiq/adapter-memory` does not, so an opted-out anchored filter can return different records in memory than on MySQL or SQLite. Note also that folding a `character(n)` column on Postgres drops its padding, so an `endsWith` on a blank-padded column matches where the unfolded comparison does not.
:::

## Schema options

```typescript
defineSchema<User>({
    filters: {
        allowed: ['id', 'name', 'age'],
        mapping: { aliasId: 'id' },
        default: eq('status', 'active'),
        // accept (return the filter), replace (return any condition,
        // including a compound), or reject (return undefined); a hook
        // that returns nothing rejects every filter.
        validate: async (filter) => filter,
    },
});
```

| Option | Description |
|---|---|
| `allowed` | Filterable field names. Omit to allow all; `[]` blocks the parameter. |
| `default` | Condition applied when the client sends no filters. |
| `mapping` | Alias → field translation applied before validation. |
| `relations` | Relations a filter may traverse (`relation.field` keys and array operators on a relation). Defaults to `relations.allowed` (with the relations `default` folded in); see [Nested fields](#nested-fields). |
| `arrays` | JSON array columns an array operator (`size`, `elemMatch`, `all`) may target. Undeclared: every non-relation target is permitted unless strict; `[]` refuses them all. See [Array columns](#array-columns). |
| `validate` | Sync or async per-filter hook: inspect a parsed `Filter`, replace it with any condition, or reject it. The root schema's hook judges every leaf under its full path; the hook of a related schema additionally judges the leaves whose field it owns (`relation.field` keys, `elemMatch` interiors). Receives the [parse context](/guide/schemas#validate-hooks-parse-context) as its second argument. |
| `caseSensitive` | Fields whose equality comparisons stay exact instead of the [case-insensitive default](#case-sensitivity). |
| `indexed` | Check the parsed tree against the schema `indexes` declaration: `'anchor'` (or `true`) requires one index-leading conjunct per AND group, `'cover'` full prefix coverage. See [Indexes](/guide/schemas#indexes). |

`validate` runs after key resolution, mapping and value coercion, and receives the caller-supplied [`context`](/guide/schemas#validate-hooks-parse-context) (e.g. the authenticated actor) as its second argument. Return the original filter to accept it, another condition to replace it, or `undefined` to reject that leaf; an inspect-only hook must still `return` the filter, otherwise every leaf is rejected. The replacement may be any condition, including a compound: an authorization decision like "you may filter on `realm_id`, but only within your realms" stays attached to the leaf that triggered it, `and(filter, preserve(inArray('realm_id', actor.realmIds)))`, instead of being injected separately after the parse. `$elemMatch` conditions are validated inside-out: every interior leaf passes its hook, then the `elemMatch` filter itself. The return value may also be a Promise of any of those results. On the server, [schema-aware encoding](/packages/codec-url) re-runs the schema-bound decoder, so a validator that is not idempotent (e.g. one that appends to the value) transforms a filter twice between a schema-aware `encode()` and the receiving `decode()`: keep validators idempotent.

Each leaf is judged by up to two hooks, and must pass both:

- The hook of the schema that **owns** its field, with the field relative to that schema, the same [target-schema authorization](/guide/schemas#rules-that-apply-to-every-hook) the key hooks follow. `filter[realm.secret]` reaches the *realm* schema's hook as `secret` (resolved through `schemaMapping`); a multi-hop key (`items.realm.secret`) reaches the hook of its last hop. A leaf inside `elemMatch(realm, …)` reaches the realm schema's hook under its interior name, and `$this` inside such a relation interior (the related record) is judged by the realm schema's hook as `$this`. A leaf inside the element of a [JSON array column](#array-columns) reaches the hook of the schema that owns the column under the column-prefixed path: `elemMatch(tags, eq(name, 'x'))` is judged as `tags.name`, the element itself (`$this`) as `tags`. A key below a [wildcard](#wildcards) prefix stays with the hook of the schema declaring the wildcard, under the full name (`attributes.department`).
- The **root** schema's hook, for every leaf the root does not own itself, under the leaf's full path from the query root: `realm.secret` for `filter[realm.secret]` and for a `secret` leaf inside `elemMatch(realm, …)` alike, `realm.tags.name` for an element leaf of a column the realm owns. `$this` inside an interior reaches it as the path of the interior (`realm`, `realm.tags`). A root hook that guards a dotted key therefore covers every way of reaching it.

The owner hook runs first; a rejection by either ends the judgement. The `elemMatch` (or `size`) leaf itself is judged the same way, by the hook owning its target (`realm` on the root) and the root hook under its full path.

A leaf on a JSON array column and an element condition arrive under the same field: `eq(tags, 'x')` and `elemMatch(tags, eq($this, 'x'))` both reach the hook as an `eq` leaf on `tags`. The element condition is always followed by the `elemMatch` leaf on `tags` itself (operator `elemMatch`), so a hook that gates the column by rejecting that leaf covers both; to tell them apart, gate on the `elemMatch` leaf rather than the inner one.

A replacement is placed back where the leaf was. Fields of an owner hook's replacement are relative to the owning schema, those of the root hook's to the query root, and the parser re-prefixes them: a realm hook returning `and(filter, eq('tenant', 't1'))` for `filter[realm.secret]` yields `and(eq('realm.secret', …), eq('realm.tenant', 't1'))`, and inside an `elemMatch(realm, …)` the replacement stays relative to that interior. Inside an array element, return fields under the column path (`tags.label`) and spell the element itself `$this`: they are made relative to the element again. The root hook's replacement wraps the owner hook's: where the root hook returns the leaf, the owner's replacement takes its place.

A top-level conjunct of a replacement that addresses only fields outside an `elemMatch` interior is hoisted next to that `elemMatch` leaf, at the position it belongs to: a root hook returning `and(filter, preserve(eq('tenant_id', …)))` for a leaf inside `elemMatch(tags, …)` yields `and(elemMatch(tags, …), tenant_id …)`. A replacement the parser cannot place rejects the leaf, as if the hook had returned `undefined`: a field on the column (or relation) path itself (it would silently turn into a condition on the element), a conjunct mixing fields inside and outside the interior, a replacement leaving nothing at the leaf's position, `$this` returned for a `relation.field` leaf, or a custom condition the parser cannot re-prefix. The client chooses between spellings such as `realm.name` and `elemMatch(realm, eq(name, …))`, so the spelling must not turn a request into a server error. A rejected leaf follows the failure policy of the schema whose hook rejected it; a call-time `throwOnFailure` still wins. A schema without a filters hook accepts the leaves it owns.

Return a fresh residual on every call: a hook returning one shared, module-level `preserve(...)` constant hands the same node to every request, and the parser tracks residuals by node identity.

All filter composition is ordered logical AND, so a later merge carries the complete replacement as a conjunct and never removes it. The deprecated simple URL dialect cannot express compounds: schema-aware encoding through it throws `FEATURE_UNSUPPORTED` for a query whose validator produced one; the default expression dialect encodes it.

Preserve the **residual**, not the whole group. `preserve(and(filter, ...))` also keeps the client leaf from being pruned by a rejected relation. With `and(filter, preserve(...))`, the client leaf prunes normally and only a residual that itself needs a rejected relation raises `SchemaError` (`ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED`). That is the genuine validator contradiction, for the residual of the root schema's hook. A residual the hook of a related schema returns sits under the relation the client traversed to reach it (`filter[realm.name]` with a realm hook returning `and(filter, preserve(eq('tenant', …)))` yields `realm.tenant`): when the relations hook rejects that relation, the request fails as a client error instead of a `SchemaError`: under a dropping policy the client leaf that brought the residual is refused with `KEY_PATH_NOT_ALLOWED`, under a throwing one the relation rejection itself is raised. Nothing is dropped silently, so the query never widens. `preserve()` exists for this relation-pruning policy, not filter composition.

Use the synchronous `parse()` / `decode()` / schema-aware `encode()` methods when every validator is synchronous. Use their `Async` counterparts when a validator may be asynchronous:

```typescript
const query = await parser.parseAsync(input, { schema });
const decoded = await codec.decodeAsync(req.query, { schema });
const encoded = await codec.encodeAsync(query, { schema });
```

The async path awaits validators sequentially in filter-tree order. Calling a synchronous method when a validator returns a Promise/thenable throws a `SchemaError` with `SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER`. Compound `and`/`or` structure is preserved; if every submitted leaf is rejected, the schema default is applied.

## Regex trust model

The `regex` operator's pattern is **passed through to the consuming engine**; rapiq does not analyze, rewrite or sandbox it:

- [`@rapiq/adapter-sql`](/packages/adapter-sql) and [`@rapiq/adapter-typeorm`](/packages/adapter-typeorm) hand the pattern to the database engine to interpret and validate: the engine's own syntax checks, limits and timeouts govern it.
- [`@rapiq/adapter-memory`](/packages/adapter-memory) compiles the pattern with JavaScript's backtracking `RegExp` engine and evaluates it against every record; a crafted pattern (nested quantifiers such as `(a+)+$`) over long field values can burn CPU (ReDoS). Compilation rejects invalid syntax, not pathological patterns.

Whether a hostile pattern can reach an evaluator depends on the input dialect:

- The **URL dialects cannot carry one**: `regex` has no wire spelling, so queries decoded by [`@rapiq/codec-url`](/packages/codec-url) never contain a regex condition.
- The **[MongoDB-style parser](/packages/parser-mongo) accepts `$regex`** (a pattern string or `RegExp`) from client documents.

::: warning Gate `$regex` for untrusted clients
An application that parses untrusted mongo-style filter documents and evaluates them in-process with `@rapiq/adapter-memory` must gate the operator; the `allowed` list does not help, since `$regex` applies to allowed fields.
:::

The [`validate` hook](#schema-options) sees every parsed leaf and can reject regex conditions:

```typescript
import { FilterFieldOperator, defineSchema } from '@rapiq/core';

const schema = defineSchema<User>({
    filters: {
        allowed: ['id', 'name'],
        validate: (filter) => {
            // reject client-submitted regex conditions
            if (filter.operator === FilterFieldOperator.REGEX) {
                return undefined;
            }

            return filter;
        },
    },
});
```

A root schema's hook sees every leaf under its full path (see [Schema options](#schema-options)), so a `$regex` gate on the root also covers `realm.name`; the realm schema's own hook judges it as well, so a gate declared there covers every root that reaches the realm.

A leaf rejected by `validate` follows the same drop-vs-throw policy as every other rejection: it is dropped by default, and raises `KEY_VALIDATE_REJECTED` under [`throwOnFailure`](/guide/schemas#failure-behavior-drop-vs-throw), where it appears in the [trace](/guide/errors#issue-traces) the error carries. A dropped leaf is not reported: the raised error is the only channel. To drop a leaf quietly under a throwing schema, return a replacement condition instead of `undefined`. Softer gates work the same way: cap the pattern's source length or match it against a vetted list, and return the filter when it passes.

## On violation

Legacy simple and MongoDB field-key failures follow the schema's drop-vs-throw policy. Expression filters are precise: syntax and schema-key violations always fail the parse, recorded on the [issue trace](/guide/errors#issue-traces) of the raised `inputRejected` error. See [Error Handling](/guide/errors).
