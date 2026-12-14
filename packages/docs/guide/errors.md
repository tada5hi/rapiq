# Error Handling

Every error rapiq throws extends `BaseError` and carries a machine-readable `code` from `ErrorCode`: no raw `Error`s, no string matching. This page maps the hierarchy, the codes, and how to translate them into HTTP responses.

## The hierarchy

```txt
BaseError { code: ErrorCode }
├── BuildError            defineQuery / helpers: malformed build input
├── MergeError            mergeQueries / node merge: discarded field conditions, conflicting groups
├── ParseError            parsers & decoders: invalid client input
│   ├── FieldsParseError
│   ├── FiltersParseError
│   ├── PaginationParseError
│   ├── RelationsParseError
│   ├── SortsParseError
│   ├── GroupsParseError
│   └── AggregatesParseError
├── AdapterError          backends & encoders: query exceeds the target's subset
├── CodecError            codec registry: unresolvable dialect
└── SchemaError           schema registry: misconfigured or unresolvable schema
    ├── SchemaEntityMismatchError        @rapiq/adapter-typeorm: schema keys unknown to the entity
    └── SchemaEntityIndexMismatchError   @rapiq/adapter-typeorm: declared indexes the entity lacks
```

## Where errors come from

### Build time (caller bug)

`defineQuery` and the condition helpers throw `BuildError` on malformed input: an unknown `$` operator, an invalid key, a bad value shape. These indicate a programming error, not bad user input:

| Code | Trigger |
|---|---|
| `INPUT_INVALID` | input that isn't a valid build shape |
| `KEY_INVALID` | syntactically invalid field key |
| `KEY_VALUE_INVALID` | value shape doesn't fit the operator |
| `KEY_UNKNOWN` | unrecognized top-level `defineQuery` input key |
| `KEY_AMBIGUOUS` | both `sorts` and its deprecated alias `sort` supplied together; a duplicate group or aggregate [output key](/guide/grouping#output-keys), or two groups of one column |
| `OPERATOR_UNSUPPORTED` | unknown `$` operator key |

### Merge time (caller bug)

`MergeError` with `FIELDS_CONDITION_DISCARDED`: a fields merge collision would drop a [field condition](/guide/fields#row-scoped-fields), which hides the field's value on some rows. Keep the query carrying the condition as the receiver instead of merging it underneath one without it.

`MergeError` with `KEY_AMBIGUOUS`: two queries carry different non-empty `groups` or `aggregates` (including the same wire form once resolved by a parse and once unresolved from the build layer); merging would fabricate or drop a grain. See [Grouping & Aggregates](/guide/grouping#merging).

Filters have no such code: [`merge()`](/guide/merging-queries#filters-monotonic-conjunction) is total. It composes every predicate with ordered logical AND, so composition narrows instead of failing.

### Parse time (client input)

Most parser parameters throw subclasses of `ParseError` when `throwOnFailure` is enabled and otherwise drop disallowed input. Expression filters are stricter: schema-key violations always throw because an expression cannot be partially reinterpreted safely. See [drop vs. throw](/guide/schemas#failure-behavior-drop-vs-throw).

| Code | Trigger |
|---|---|
| `KEY_NOT_ALLOWED` | key outside the schema's allow-list |
| `KEY_PATH_NOT_ALLOWED` | relation path rejected by an allow-list or the relations context |
| `KEY_VALIDATE_REJECTED` | key rejected by a schema [`validate` hook](/guide/schemas#validate-hooks-parse-context) |
| `KEY_COMBINATION_NOT_INDEXED` | `filters` or `sorts` combination an [`indexed` schema](/guide/schemas#indexes)'s declared indexes cannot serve |
| `KEY_INVALID` | syntactically invalid key under an open schema |
| `KEY_PATH_INVALID` | unresolvable relation path |
| `KEY_VALUE_INVALID` | malformed value for an operator |
| `FILTER_VALUE_TYPE_INVALID` | a filter value the declared [field type](/guide/filters#field-types) cannot read (`eq(age,'abc')` on an `integer` field); recorded as an issue |
| `FILTER_OPERATOR_TYPE_INVALID` | a filter operator the declared field type does not support (`startsWith` on an `integer` field); recorded as an issue |
| `KEY_AMBIGUOUS` | both `sorts` and its deprecated alias `sort` supplied at once; a duplicate group or aggregate [output key](/guide/grouping#output-keys), or two groups of one column (recorded on the issue trace) |
| `LIMIT_EXCEEDED` | `page[limit]` above the schema's `maxLimit` |
| `OPERATOR_UNSUPPORTED` | a recognized dialect operator with no AST counterpart (MongoDB-style parser: known operators like `$type` / `$where` / `$text` / `$expr`, or `$not` over a bare `$regex`); a grammar error that throws regardless of the drop policy |
| `SYNTAX_INVALID` | malformed expression / document grammar |
| `INPUT_REJECTED` | one or more parts of the input were rejected: the code of every aggregated parse failure, see [Issue traces](#issue-traces) |
| `INPUT_INVALID` | non-object top-level input |

Two dialects are stricter than the drop policy for grammar: **grammar errors always throw**, regardless of schema settings. A malformed expression string ([expression parser](/packages/parser-expression)) or a broken `$`-operator document ([MongoDB-style parser](/packages/parser-mongo)) has no silent-drop reading.

`KEY_AMBIGUOUS` is unconditional too, on every surface (`defineQuery`, `defineSchema`, and every parser/codec `parse()`/`decode()`): supplying both `sorts` and its deprecated alias `sort` throws regardless of `throwOnFailure`, since the two spellings name one parameter and picking a winner would silently drop the other. This is a narrower guarantee than [unknown keys are rejected](/guide/building-queries): parsers still ignore an unrelated key they don't recognize; only `defineQuery` and `defineSchema` reject those.

### Encode/apply time (query exceeds the target)

`AdapterError`: the query is valid, but the target can't express it:

| Code | Trigger |
|---|---|
| `OPERATOR_UNSUPPORTED` | e.g. `regex`/`mod`/`exists`/`elemMatch` on a URL wire |
| `FEATURE_UNSUPPORTED` | e.g. `regex` on a dialect without regex support; `mod` on a dialect without a modulo spelling; `or(...)` over the simple URL dialect; values that wouldn't survive the wire round trip; a query whose `Field` carries a [`condition`](/guide/schemas#condition-verdicts) (`fields:condition`) or a [`nameSuffixCondition`](/guide/fields#wildcards) (`fields:name-suffix-condition`) |
| `KEY_VALUE_INVALID` | an operand the column's type cannot hold, found while binding it: a [date operand](/guide/filters#date-values) that denotes no instant, or a non-uuid operand on a TypeORM `uuid` column. Usually a **400**, see below |
| `KEY_AMBIGUOUS` | a hand-built grouped query with a duplicate [output key](/guide/grouping#output-keys) or two groups of one column, refused by every grouped entry point (see [Grouping & Aggregates](/guide/grouping#errors)) |
| `CONDITION_DETACHED` | a condition the built-in consumer cannot lower: either a live custom `ICondition` that needs a compatible custom adapter/visitor, or detached runtime data from a JSON/RPC/cache round trip. Rebuild detached data with the condition helpers; dropping either would silently widen the result set |

The URL encoders throw these too; a codec never silently changes what a query means. See [What fits on the wire](/guide/wire#what-fits-on-the-wire).

A `FEATURE_UNSUPPORTED` error from `AdapterError.featureUnsupported(...)` also carries the refused capability tag (e.g. `regexp`, `filters:mod`, `filters:regex`) as a structured `error.feature` string, so a capability matrix can be built by reading the property instead of parsing the message:

```typescript
try {
    adapter.execute(query);
} catch (e) {
    if (e instanceof AdapterError && e.code === ErrorCode.FEATURE_UNSUPPORTED) {
        // e.feature, e.g. 'filters:mod'
    }
}
```

`error.feature` is `undefined` for every other `AdapterError` factory (`operatorUnsupported`, `conditionDetached`). Grouped queries add their own tags (`groups`, `groups:bucket`, `aggregates:fan-out`, ...), listed in [Grouping & Aggregates](/guide/grouping#errors).

A [key resolver](/guide/key-resolvers) adds its own tags. A claimed key the request names where the adapter cannot serve it is refused by every adapter: `sorts:key-resolver`, `groups:key-resolver`, `aggregates:key-resolver`, `relations:key-resolver` for an include naming one (a prefix is no relation), `filters:key-resolver` for a filter on a key whose resolver answers neither a condition nor a fragment for the leaf (a value of a remote source, say), `filters:key-resolver-elem-match` for a filter on one inside an `elemMatch` interior (the interior binds every leaf to one element, which a fragment per leaf cannot express) and `filters:key-resolver-prefix` for a filter on a wildcard prefix itself (the whole map is no single row); `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` add `key-value:relation-selected` for an include of, or a field below, the relation of rows a load reads. The request named the key, so each of these eight carries an issue trace at it and is answered with a **400**. The rest are server configuration faults: `key-resolver:schema` for a read with key resolvers on an adapter without the `schema` option (see [where the schema of a path comes from](/guide/key-resolvers#where-the-schema-of-a-path-comes-from)); `fields:condition-key-resolver` for a [field condition](/guide/fields#row-scoped-fields) reading a claimed key as an operand (the condition is your own, attached by a fields hook, so keep its operands to columns); `filters:key-resolver-condition` for the condition a key resolver answers when it is no condition, reads a claimed key, crosses a to-many relation (refused where the adapter sees cardinality: typeorm, prisma, drizzle; memory when the records hold an array there) or holds a condition of your own class, an `elemMatch` interior included; `filters:key-resolver-fragment` for a fragment a key resolver answers that the adapter cannot render (no predicate on memory, no statement and parameters on sql, no `where` or boolean on prisma and drizzle); `filters:key-resolver-path` from `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` for a filter on a key a resolver claims on the records above a to-many relation the key crosses (the built-in factories refuse a name that is a relation, so only a custom resolver claims such a key); raised when a key is resolved or a whole read is planned, `key-resolver:overlap` (two resolvers of one schema claim one key, or, checked by `@rapiq/adapter-typeorm`, `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle`, a resolver claims, or a read without a fieldset would mount, a column or relation of the entity, model or table of its records; the key-value factories and the generic resolvers check the names they serve when the adapter is constructed, a schema's own resolvers the first time a read meets them); raised when the loads of a read are planned, `key-load:reference` (a load reading rows names no `reference`, or one that is no property of its records: a dotted path or an escaped dot the adapter does not select, see [key resolvers](/guide/key-resolvers#the-low-level-seam)), `key-load:read` (a `@rapiq/adapter-prisma` or `@rapiq/adapter-drizzle` load reads both a relation of rows and through `fetch`), `key-load:requires` (a load requires such a dotted path) and `key-load:primary-key` (the fieldset narrows a level to keys whose loads select no column of it, and the adapter knows no primary key to select: always on `@rapiq/adapter-sql`, on `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` with a metadata naming none), and on `@rapiq/adapter-sql` `key-load:mapped-column` (a level read without a fieldset has a load reading a column [`resolveFieldName`](/packages/adapter-sql#column-names) maps); `key-resolver:name` when a generic resolver (`defineComputedKey()`, `defineRemoteKey()`) or a mount of `@rapiq/core` (`flatKeyMount()`, `prefixKeyMount()`) is created with a name that is neither an undotted key nor a wildcard prefix, and `key-resolver:fetch` when the `fetch` of a remote key answers no `Map`; and, raised when the adapter or the resolver is constructed, for the key-value factories `key-value:keys-or-prefix`, `key-value:key` (a flat key that is no undotted free-form key), `key-value:prefix` (no valid wildcard prefix), and `key-value:overlap` (two key-value sources of one schema serve one name); `key-resolver:overlap` too for a generic resolver (`defineComputedKey()`, `defineRemoteKey()`) serving a name another resolver of its schema serves; `@rapiq/adapter-typeorm` adds `key-value:schema` (a key table whose target joins on `foreignKey` to another entity than the one of the schema it is registered under) and `key-value:reference` (a key table serving records without entity metadata names no `reference`), both raised when the key is read; `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` add `key-resolver:metadata` (key resolvers next to a metadata lacking `getModel` / `getTable` or `hasField`), `key-value:relation-shared` (two resolvers of one schema read one relation) and `key-value:relation-selected` when the caller's `base` arguments select the relation of rows a load reads, or a field condition reads it; `@rapiq/adapter-memory` adds `key-resolver:async-mount` (a resolver fetching or mounting asynchronously in the synchronous `apply()`: use `applyAsync()` or `applyQueryAsync()`). A load set of `@rapiq/adapter-kit` refuses an adapter's misuse with `key-load:item` (an item of another plan) and `key-load:overlap` (a merge while another merge of the set, its rows or its mount pending, is unfinished). Each is a **500**: none carries an issue trace.

`@rapiq/adapter-typeorm` refuses a key below a column, such as a key of a JSON map column without a resolver (`fields=prefs.theme`), with `fields:map-key`, `filters:map-key` or `sorts:map-key`. The client named the key, so that error carries an issue trace and is answered with a **400**. So does `filters:comparison`: an equality, ordering or membership filter on a column the database has no such operator for, a postgres `json` column (unlike `jsonb`), refused by `@rapiq/adapter-typeorm`, by `@rapiq/adapter-drizzle` where the metadata names the column type (`columnType: 'PgJson'`) and, for ordering, by `@rapiq/adapter-prisma` on a postgres `@db.Json` field; `@rapiq/adapter-prisma` also refuses with it a test for a database null on a nullable `Json` field (a null check, a `null` membership member, the null arm of `ne`/`nin`), which prisma expresses only as `Prisma.DbNull`.

### Codec dispatch

`CodecError` with `CODEC_UNRESOLVABLE`: a payload named a codec that isn't registered. See [@rapiq/codec-url](/packages/codec-url).

### Schema registry (server bug)

`SchemaError`: the `SchemaRegistry` was misused or misconfigured. Like `BuildError`, these indicate a programming error on the receiving side:

| Code | Trigger |
|---|---|
| `SCHEMA_NAME_INVALID` | `registry.add()` with a schema that has no `name` |
| `SCHEMA_UNRESOLVABLE` | `registry.getOrFail()` for a name that isn't registered |
| `KEY_UNKNOWN` | `defineSchema()` with a top-level option key it doesn't recognize |
| `KEY_AMBIGUOUS` | `defineSchema()` with both `sorts` and its deprecated alias `sort` |
| `KEY_INVALID` | `defineSchema()` with an invalid `groups` / `aggregates` function declaration (`SchemaError.functionInvalid`), see [named functions](/guide/grouping#named-functions) |
| `SCHEMA_WILDCARD_INVALID` | `defineSchema()` with a malformed [wildcard entry](/guide/schemas#wildcards), a wildcard in a `default`, or a wildcard prefix the schema also declares a relation |
| `SCHEMA_FIELD_TYPE_INVALID` | `defineSchema()` with an invalid [`types`](/guide/schemas#field-types) entry: an unknown type name, an empty enum, a reserved key segment, or a type other than `json` on a `filters.arrays` entry; `deriveFieldTypesFromJsonSchema()` with a JSON Schema describing no object with `properties` |
| `SCHEMA_FIELD_TYPE_MISMATCH` | an adapter's schema assert (`assertSchemaMatchesEntity`, `assertSchemaMatchesModel`, `assertSchemaMatchesTable`) found declared `types` contradicting their columns; `error.mismatches` lists each `{ key, type, column }` |
| `SCHEMA_KEY_VALIDATOR_CONFLICT` | a `fields`/`relations`/`sorts` sub-schema declares both [`validate` and `validateMany`](/guide/schemas#batched-validation-with-validatemany); thrown while the schema is constructed, since there is no sensible precedence between them |
| `SCHEMA_OPTIONS_CONFLICT` | a filters parse was given both `schema` and [`types`](/guide/filters#types-without-a-schema), which exclude each other |
| `SCHEMA_OPTION_UNSUPPORTED` | a parser was given an option it cannot apply: [`types`](/guide/filters#types-without-a-schema) on the expression filters parser |
| `SCHEMA_PRESERVED_CONDITION_PRUNED` | the [relations gate](/guide/relations#validate-hooks) rejected a relation that a [`preserve()`](/guide/merging-queries#preservation-is-for-relation-pruning) filter condition needs; the two validators contradict each other, see [scoping a filterable field](/guide/recipes/authorization#scoping-server-conditions) |
| `SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER` | `parse()` (or a synchronous codec method) encountered an async validator (a filter validator, a key validation hook or a groups / aggregates hook); use the corresponding `Async` method |
| `SCHEMA_ENTITY_MISMATCH` | `assertSchemaMatchesEntity` (`@rapiq/adapter-typeorm`) found schema keys unknown to the entity; thrown as `SchemaEntityMismatchError`, which carries the offending `schema`, `entity` and `keys`; see [validating schemas against entities](/packages/adapter-typeorm#validating-schemas-against-entities) |
| `SCHEMA_ENTITY_INDEX_MISMATCH` | `assertSchemaMatchesEntity` (`@rapiq/adapter-typeorm`) found an [`indexes`](/guide/schemas#indexes) sequence that leads no primary key, unique constraint or index of the entity; thrown as `SchemaEntityIndexMismatchError`, which carries `schema`, `entity` and the offending `indexes`; see [declared indexes](/packages/adapter-typeorm#declared-indexes) |

## Issue traces

A request can violate several policies at once, so a parse raises ONE general failure carrying the whole trace of what went wrong on `error.issues`:

```typescript
try {
    codec.decode(req.query, { schema: 'user' });
} catch (e) {
    e.code;       // 'inputRejected', always
    e.issues;     // what was rejected, and where
}
```

::: warning Upgrading from 2.0?
A throwing parse used to fail at the first violation and raise that parameter's own class. A whole-query parse now aggregates and raises `ParseError` (`inputRejected`) instead, so `catch (e) { if (e instanceof FieldsParseError) }` no longer matches there. Use [`isParseError`](#recognizing-an-error) to recognize a client-input failure, and branch on `e.issues` for what was rejected. Single-parameter parses still raise their parameter's class.
:::

The code is `INPUT_REJECTED`, and the class says which parse failed:

| Call | Raises |
|---|---|
| a whole-query `parse()` / `decode()` | `ParseError` |
| a single-parameter parse (`parseFields`, `SimpleSortsParser.parse`, …) | that parameter's class (`FieldsParseError`, `SortsParseError`, …) |

A single-parameter parse names its parameter because the caller asked about one parameter, so saying which one is the whole truth. A query parse names none: a request can violate policies in four parameters at once, an error advertising one of them would describe a *subset*, and a consumer branching on that class would act on the part it happened to be handed. The sub-parser failures a query parse catches are merged into its trace rather than raised, so nothing is lost by generalizing: `error.issues` still says which parameter each rejection came from.

Issues are plain data, never `Error` instances: a request may produce many, and only the one error a parse ultimately throws pays for a stack. Every issue is a **failure**: there is no severity, and nothing a parse does without rejecting anything (a substituted default, an entry a rejected relation dragged along) is recorded.

The nodes are [blemish](https://github.com/tada5hi/blemish) issues, the shared issue-tree model, so a rapiq trace crosses library boundaries unchanged: a validator you call inside a [`validate` hook](/guide/schemas#validate-hooks-parse-context) speaks the same shape, and a consumer can nest a rapiq trace inside its own. An issue is one of two node kinds, discriminated by `type`. Both carry:

| Field | Meaning |
|---|---|
| `path` | canonical, alias-resolved position, leaf included: `['items', 'title']`. Empty for a parameter-level issue |
| `message` | human-facing text. **Not** contractual: branch on `code` |
| `meta` | provenance the position cannot express, see below |

`type: 'item'` is a rejected piece of input, and adds:

| Field | Meaning |
|---|---|
| `code` | the same `ErrorCode` the error carries: the machine contract |
| `expected` | the expected value, when a validator supplies one |
| `received` | the offending value, when a value rather than a key was the problem |

`type: 'group'` stands for the failures below it, in its own `issues` array (plus an optional `code`). Nesting is the whole tree: there is no parent pointer and no depth field.

`expected` and `received` are available on the live in-process issue for diagnostics.
The default `BaseError.toJSON()` boundary omits both recursively; serialize a rapiq
error directly without assuming raw validation values will cross that boundary.

rapiq claims two `meta` keys, both of them facts a consumer cannot reconstruct from the path:

| Key | Meaning |
|---|---|
| `meta.parameter` | canonical parameter that owns the violated policy (`filters`, not the wire's `filter`). A `fields` rejection and a `filters` rejection at `['items', 'secret']` are otherwise indistinguishable |
| `meta.key` | raw client spelling at the position that failed. The path is alias-resolved, so the spelling is gone from it |

`meta` is an open bag, so read those through the accessors rather than casting:

```typescript
import { extractIssueKey, extractIssueParameter } from '@rapiq/core';

extractIssueParameter(issue); // 'filters' | 'fields' | ... | undefined
extractIssueKey(issue);       // the raw client spelling, when it differs
```

### One issue per key or per relation {#issue-granularity}

A filter on a rejected relation is reported at a different granularity per dialect. The legacy simple dialect groups its filter keys by relation before resolving them, so `filter[role.id]=1&filter[role.name]=x` with `role` rejected records **one** issue for the relation, with `meta.key` set to the prefix (`role`). The mongo dialect resolves each key on its own and records one issue per key (`meta.key` is `role.id`, then `role.name`). The expression dialect fails fast at the first key violation (see [the raise condition](#the-raise-condition)), so it records one issue, for `role.id`. Code and path agree in every dialect, so branch on `code` and `path` rather than counting issues.

Every node's `path` is **absolute**, group included, because merging a nested trace into an enclosing one rewrites the children: a site reports where it failed relative to itself and never has to know the whole position. Recursive validator paths stay absolute through nested filter/simple normalization; `ITSELF` adds no segment. `flattenIssueItems` therefore hands you leaves that already know where they sit:

```typescript
import { flattenIssueItems } from 'blemish';

flattenIssueItems(e.issues).map((issue) => issue.path);
```

The trace has exactly one channel. A parse that raises nothing discards it, so under the default drop policy there is no trace to read: [`throwOnFailure`](/guide/schemas#failure-behavior-drop-vs-throw) is what turns rejections into something you can inspect.

### The raise condition

Throw mode does not stop at the first violation. The parse records, keeps going across every parameter, and raises once at the end:

```typescript
parser.parse({ fields: ['nope1'], filters: { nope2: 'x' } }, { schema: 'user' });
// ParseError, code 'inputRejected', issues: [fields/nope1, filters/nope2]
```

`issues` is an ordinary property, so it shows up when you inspect or spread the error. One consequence worth knowing: deep equality reads enumerable properties, so `expect(fn).toThrow(FiltersParseError.keyNotPermitted('x'))` compares the **trace** too. Assert the class, the `code`, or reach into `issues`, not whole errors.

Whether a violation is recorded is decided per site by the policy in effect there, so a dropping `fields` block and a throwing `relations` sub-schema coexist in one request: only the latter contributes. A violation takes the policy of the site that found it, which is also what decides what it means: under `throwOnFailure` a limit above `maxLimit` is a rejection, not a clamp.

Every rejection is recorded: allow-list and relation-path rejections, `validate` hook rejections (fields, sorts, relations **and** filters), unusable filter values, malformed parameter input, pagination values that don't parse, and [`indexed`](/guide/schemas#indexes) combinations that fail the parse. `MAX_ISSUES` counts leaf violations, including leaves nested in groups. Group shape is preserved while an oversized tail is truncated, and ordinary issue leaves preserve encounter order. If a terminal structural abort arrives at a full trace, only the final retained ordinary leaf is displaced so the trace remains bounded and still records why that parameter stopped parsing. The first retained violation is never displaced.

An issue in one parameter does not suppress another parameter's independent index check: invalid `filters` and `sorts` combinations are both reported. Only a prior failure in the same parameter suppresses its consequence errors, and the index checks judge the tree that would execute: the keys a rejected relation drags along are pruned first, so they never surface as index violations of their own. An explicit empty allowlist denies every supplied key through normal validation; under the established drop policy that remains silent and defaults keep their established behavior. Mongo document grammar errors still throw independently of the policy.

Structural failures still end their own parameter: a malformed expression string or a `$`-operator document has no partial reading, so it aborts that parameter and the other four still parse (and still report). **Every** error a parse raises carries its trace, structural aborts included, so `error.issues` is always the thing to render. The abort becomes an issue like any other rejection: only a rapiq parse error is ever caught (a genuine server bug propagates untouched), and everything a client-input failure knows is in its issue.

The public expression parser's `parseExact()` and `parseExactAsync()` calls own and finalize an aggregate `filters` trace too. On failure they raise the aggregate `FiltersParseError` envelope and expose the underlying validation or syntax violations through `error.issues`; callers do not need to handle a raw structural error separately.

A site that fails fast rather than recording (the expression dialect resolves keys under an always-throwing scope, since an expression cannot be partially reinterpreted) attaches the position it failed at to the error it throws. Whoever catches it merges that trace into its own (blemish's `prefixIssuePath` is that step), so the rejection reports `['secret']` rather than naming its parameter and nothing else.

Four consequences worth knowing when you enable `throwOnFailure`:

- Branch on `issues`, not on the error class. `catch (e) { if (e instanceof FieldsParseError) }` no longer matches an aggregated parse; `isParseError(e)` and `e.issues` do.
- `validate` hooks now run for keys that the first throw used to shield.
- A filters `validate` hook that returns `undefined` now throws `KEY_VALIDATE_REJECTED`, symmetric with the fields/sorts/relations hooks. A hook that means "drop this quietly" returns a replacement condition instead.
- A `ParseError` (or subclass) thrown from a `validate` hook is caught like a structural abort and becomes an issue on the aggregate, carrying the hook's `code` and `message` at the parameter root; the parse still raises `inputRejected`, whatever the schema's drop policy says. Any other error a hook throws propagates untouched, as a server bug should. Return `undefined` (or a replacement condition) to reject a key with its position on the trace.

### Formatting a trace for a response

`@rapiq/codec-url` normalizes a trace into its response format, mapping the canonical parameter onto the wire vocabulary; only the transport knows that `filters` reaches the client as `filter`. The members follow the JSON:API error object rapiq's query vocabulary is modelled on, so the output drops straight into an `errors` array:

```typescript
import { formatIssues } from '@rapiq/codec-url';

formatIssues(error.issues, { status: '400' });
// [{
//     status: '400',
//     code: 'keyNotAllowed',
//     detail: 'The key secret is not permitted.',
//     source: { parameter: 'fields' },
//     meta: { path: 'secret' },
// }]
```

It renders the **leaves**: what a group stands for is already said by the issues below it, each at the absolute position merging gave it.

## Recognizing an error

`instanceof` compares class identity, which two copies of `@rapiq/core` in one process do not share (mixed ESM/bundled builds, or a dual-packaged dependency). On any boundary a foreign copy could reach, prefer the guards:

```typescript
import { isParseError } from '@rapiq/core';

if (isParseError(e)) {
    // e.code, e.issues
}
```

`isBaseError` and `isParseError` read the `@instanceof` brand chain every rapiq error carries, so they survive the duplication that `instanceof` does not, and, because [`toJSON`](#crossing-a-boundary) emits the chain, they also recognize an error that arrived as JSON. The brand itself is non-enumerable, so it changes neither deep equality nor what a spread copies. rapiq's own parsers use these guards internally: a foreign `ParseError` slipping past an `instanceof` check would have been rethrown instead of recorded, and the trace would have come back empty.

## Crossing a boundary

`JSON.stringify(error)` emits a boundary-safe rapiq error, so a failure survives a worker, an SSR
hop or a gateway. Its `issues` retain their structure, but live diagnostic `expected` and `received`
values are omitted:

```json
{
    "name": "FiltersParseError",
    "message": "The input was rejected: 1 violation.",
    "code": "inputRejected",
    "issues": [{ "type": "item", "code": "keyNotAllowed", "path": ["secret"], "message": "…" }],
    "@instanceof": ["@ebec/core/BaseError", "@rapiq/core/error", "@rapiq/core/error/parse"]
}
```

The `@instanceof` chain is what makes the guards keep working on the far side: `isParseError`
matches a **plain object** carrying the chain, not just a live error, so a receiver can
branch on it without reconstructing anything. `instanceof` could never answer that question.

rapiq's errors extend [`@ebec/core`](https://github.com/tada5hi/ebec)'s, the error substrate
the other libraries in the family share, which is where the chain, the class name, the stack
capture and this payload come from. rapiq adds the one part that is its own: `issues`. It
does **not** use ebec's group mechanism (`errors: Error[]`), because everything rapiq
aggregates is a rejection, which is data.

## Mapping to HTTP responses

A rapiq error carries an issue trace exactly when the client caused it, so a typical endpoint answers an error with issues with a **400** and rethrows everything else:

```typescript
import { isBaseError } from '@rapiq/core';
import { formatIssues } from '@rapiq/codec-url';

app.get('/users', async (req, res) => {
    try {
        const query = codec.decode(req.query, { schema: 'user' });

        if (!query) {
            return res.status(400).end(); // non-object input
        }

        adapter.execute(query);
        // ...
    } catch (e) {
        if (!isBaseError(e) || e.issues.length === 0) {
            throw e; // everything else is a server bug
        }

        // client input outside the contract: every violation of the
        // request, not just the first one
        return res.status(400).json({ errors: formatIssues(e.issues, { status: '400' }) });
    }
});
```

- `ParseError` (with `throwOnFailure`) → **400**: the client broke the contract; inspect `e.issues` for each offending key. The aggregate envelope's `e.message` does not name a specific key.
- `BuildError` / `MergeError` / `AdapterError` / `SchemaError` on the server → **500**: these mean *your* code produced or forwarded something invalid. The exceptions carry a trace and are a **400**: an `AdapterError` carrying `KEY_VALUE_INVALID`, an operand the column's type cannot hold, and the refusals of a key the request named where the adapter cannot serve it (`*:map-key`, `filters:comparison`, the [key resolver](/guide/key-resolvers) tags `sorts:key-resolver`, `groups:key-resolver`, `aggregates:key-resolver`, `relations:key-resolver`, `filters:key-resolver`, `filters:key-resolver-elem-match` and `filters:key-resolver-prefix`, and `key-value:relation-selected` for an include or a field the request named). The adapter cannot tell who wrote the operand, so a condition your own code injects (a validate-hook replacement, a policy conjunct) must hold valid values for its column, or it raises the same code.
- `CodecError` with `CODEC_UNRESOLVABLE` → **400**: the client stamped a `codec=` name the server does not know. It carries a trace however it was raised, so keep a server-side `codec.encode()` with a configurable codec name out of the scope that answers traces with a 400.
- An `AdapterError` refusing an operator the backend cannot render (`FEATURE_UNSUPPORTED`, `OPERATOR_UNSUPPORTED`), such as `$regex` on SQLite, is still a **500**, even when a client's request caused it: the schema has no per-operator allow-list yet. Refuse such operators in a filters `validate` hook to answer them with a 400 (tracked in [#1044](https://github.com/tada5hi/rapiq/issues/1044)).
- `AdapterError` on the caller (encode) → fix the query or switch wire dialect; it never leaves the caller.

## Adding failure modes of your own

When extending rapiq (custom parsers, adapters), follow the same pattern: add an `ErrorCode` member and a static factory on the matching error class rather than throwing raw `Error`s.
