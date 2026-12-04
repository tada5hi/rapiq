# @rapiq/parser-simple

Parses plain object/array input (the URL-query-like "simple" dialect) into a [`Query`](/guide/query-ast). The [URL codec](/packages/codec-url) uses it for shared parameter parsing and legacy bracket-filter compatibility.

```sh
npm install @rapiq/core @rapiq/parser-simple
```

**Reach for it directly when** your input already uses the canonical parameter keys (`fields`, `filters`, `pagination`, `relations`, `sorts`), e.g. a JSON request body or an internal call. For raw URL input, use [`@rapiq/codec-url`](/packages/codec-url) instead.

## Usage

```typescript
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';

const registry = new SchemaRegistry();
registry.add(defineSchema<User>({
    name: 'user',
    fields: { allowed: ['id', 'name', 'age'] },
    filters: { allowed: ['id', 'name', 'age'] },
    relations: { allowed: ['realm'] },
    sorts: { allowed: ['id', 'age'] },
    pagination: { maxLimit: 50 },
}));

const parser = new SimpleParser(registry);

const query = parser.parse({
    fields: ['id', 'name'],
    filters: { name: '~jo~', age: '>=18' },
    relations: ['realm'],
    sorts: '-age',
    pagination: { limit: 25 },
}, { schema: 'user' });
```

`parse(input, options)` returns a [`Query`](/guide/query-ast). Options:

| Option | Description |
|---|---|
| `schema` | A `Schema` instance or the name of a registered schema. Omit to parse without validation. |
| `strict` | Override the schema's [strict mode](/guide/schemas#strict-mode) for this call. |
| `parameters` | Allow-list of parameters to parse, e.g. `['filters']`. A parameter not listed is neither parsed nor defaulted: the resulting `Query` leaves it empty, exactly as if neither input nor schema mentioned it. |
| `context` | Caller-defined value (e.g. the authenticated actor) forwarded to every [schema validate hook](/guide/schemas#validate-hooks-parse-context) this parse run invokes. Opaque to the parser; typing happens at the schema definition site (`defineSchema<RECORD, CONTEXT>`). |
| `fields` / `filters` / `relations` / `pagination` / `sorts` | Set to `false` to skip a parameter entirely. |

If `filters.validate` may return a Promise, use `await parser.parseAsync(input, options)`. `parse()` remains synchronous for schemas whose validators are synchronous and throws `SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER` if it encounters an async result.

## Schema defaults

A parameter absent from the input is still parsed, so schema defaults always apply: `fields.default` (or, without one, the `fields.allowed` selection), `filters.default`, `sorts.default` and `pagination.maxLimit` shape the resulting `Query` even when the input is empty.

To keep schema defaults from materializing for parameters you do not intend to apply, mask them with the `parameters` option:

```typescript
// a bulk delete must apply filters only: masking pagination keeps
// the schema's maxLimit from silently truncating the row selection.
const query = parser.parse(input, {
    schema: 'user',
    parameters: ['filters'],
});
```

Masked-out relations do not gate relation paths in the other parameters; they resolve exactly as if the client had requested no relations.

## Input formats

Per-parameter input shapes and the wire operator syntax are documented on the parameter pages:

- [Fields](/guide/fields): arrays, comma strings, `+`/`-` modifiers, per-relation records
- [Filters](/guide/filters): `!`, `<`, `<=`, `>`, `>=`, `~…~`, comma lists, `null`
- [Pagination](/guide/pagination): `{ limit, offset }`
- [Relations](/guide/relations): comma strings, arrays, dotted paths
- [Sorts](/guide/sort): `-` prefix, comma lists, direction objects

## Per-parameter parsers

Each parameter also has a standalone parser class (`SimpleFieldsParser`, `SimpleFiltersParser`, `SimplePaginationParser`, `SimpleRelationsParser`, `SimpleSortsParser`, `SimpleGroupsParser`, `SimpleAggregatesParser`) with the same `(input, { schema })` signature, returning that parameter's AST node. Useful when only one parameter comes from user input. Every parser exposes `parseAsync()`; `SimpleFiltersParser` also exposes `parseTypedAsync()` alongside `parseTyped()`.

`SimpleGroupsParser` and `SimpleAggregatesParser` are also what the expression and MongoDB-style parsers use: [group and aggregate terms](/guide/grouping#on-the-wire) have one grammar in every dialect. The grammar's two functions are exported: `parseCallTerms(input)` splits `bucket(createdAt,day),scope` into `CallTerm`s (`{ name, params }`), and `serializeCallTerm(term)` writes one back. Inside a whole-query parse both parameters are [opt-in](/guide/grouping#opting-in).

### Typed filter input

`SimpleFiltersParser.parseTyped<RECORD>(input, options)` behaves exactly like `parse()`, but checks field keys and value spellings against the record type. The value union is derived from the same wire-grammar table that drives decoding, so it advertises every spelling the runtime accepts. For a scalar value `V`:

| Spelling | Operator |
|---|---|
| `V` / `!V` | equal / not equal |
| `<V`, `<=V`, `>V`, `>=V` | comparisons |
| `~V~` / `!~V~` | contains / not contains |
| `V~` / `!V~` | starts with / not starts with |
| `~V` / `!~V` | ends with / not ends with |
| `null` / `'!null'` | is null / is not null |
| array of values | in list (`!` on the first element → not in) |

```typescript
const filtersParser = new SimpleFiltersParser(registry);

const filters = filtersParser.parseTyped<User>({
    name: 'jo~',   // starts with; '~jo~' (contains) & '~jo' (ends with) type-check too
    age: '>=18',
}, { schema: 'user' });
```

Two deliberate gaps: the comparison family advertises no `!` spellings (a leading `!` before `<`/`>` markers is discarded on decode, a frozen v1 quirk), and boolean fields accept no marker forms at all, only `true`/`false`/`null`/`'!null'`, because `'!true'` decodes to *not equal `true`*, which as an [exact complement](/guide/filters#null-semantics) also matches `null`/missing; it is not *equal `false`*.

::: info Widened in v2
Earlier v2 betas hand-wrote this union with prefix spellings only: `~V~` (contains), `V~` (starts with) and their negated forms `!~V~` / `!V~` were compile-time errors, even though the wire grammar always decoded them. The union now derives from the wire table, so those spellings type-check. This is a type-level widening only: the wire format is byte-for-byte unchanged and stays v1-compatible.
:::

## Wire grammar API

The filter value grammar itself is public: the single source for scalar coercion and operator-marker parsing shared by the parsers and the [URL codec](/packages/codec-url). Reach for it when a custom dialect or codec must stay byte-compatible with the simple wire format instead of re-implementing it; ordinary applications never touch it, the parser classes above consume it internally.

| Export | Role |
|---|---|
| `FILTER_WIRE_SPEC` | The marker table: prefix/suffix spelling and value mode per positive operator. Declared order is decode precedence. `in`/`nin` own no rows; a comma-joined list is a value shape, lifted on decode. |
| `FILTER_WIRE_NEGATION` | The `!` modifier. It binds only to operators with a complement twin in core's `FILTER_OPERATOR_SEMANTICS`; elsewhere a stripped `!` is discarded (frozen v1 quirk). |
| `decodeFilterWireValue(input)` | Wire value in, verdict out (`FilterWireDecodeResult`): a decoded `{ operator, value }` condition or a failure code. Never throws; drop vs. throw stays the caller's policy. |
| `encodeFilterWireValue(condition)` | Condition leaf in, wire token out. Throws typed errors for operators without a wire spelling and for values the dialect cannot express (commas, empties, marker collisions). |
| `parseFilterScalar(input)` | The pure scalar coercion (`'18'` → `18`, `'true'` → `true`, `'null'` → `null`) shared by the simple and expression dialects. No comma splitting. |
| `FilterWire*` types | `FilterWireCondition`, `FilterWireDecodeResult`, `FilterWireSpelling`, `FilterWireValueInput` and friends; the [typed filter input](#typed-filter-input) union derives from the same table. |

## Errors

Schema violations follow the [drop-vs-throw policy](/guide/schemas#failure-behavior-drop-vs-throw); with `throwOnFailure`, the per-parameter `ParseError` subclasses are thrown. See [Error Handling](/guide/errors). Filter keys below a rejected relation are reported as one issue for the relation prefix, not one per key; see [issue granularity](/guide/errors#issue-granularity).
