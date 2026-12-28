# Queries over the Wire

A `Query` crosses process boundaries through `@rapiq/codec-url`: the façade encodes the AST as a self-described URL query string and decodes incoming wire input back into the AST, validating against a [schema](/guide/schemas) along the way.

## Encoding (caller)

```typescript
import { createURLCodec } from '@rapiq/codec-url';

const codec = createURLCodec();
const queryString = codec.encode(query);
// codec=url-expression&fields=id,name&filter=gte(age%2C'18')&page[limit]=25&...

await fetch(`/users?${queryString}`);
```

New payloads use the expression filter dialect and carry `codec=url-expression`. Pass `{ stamp: false }` to omit the reserved stamp for receivers outside rapiq (e.g. strict JSON:API endpoints); untagged output is still recognized structurally on decode. The remaining URL parameters use JSON:API-style names:

| Parameter | URL key | Example |
|---|---|---|
| fields | `fields` | `fields=id,name` / `fields[items]=id` |
| filters | `filter` | `filter=and(gte(age,'18'),eq(active,'true'))` |
| pagination | `page` | `page[limit]=25&page[offset]=50` |
| relations | `include` | `include=realm,items` |
| sorts | `sort` | `sort=name,-age` |

When root and relation fieldsets encode together, the root group is spelled with the reserved `$root` token: `fields[$root]=id,name&fields[items]=id`. A lone root group keeps the bare form (`fields=id,name`). Decoding accepts `$root` and the legacy `__DEFAULT__` spelling written by early 2.0 betas.

## Decoding (receiver)

The same façade accepts a raw query string or an already-parsed object such as Express' `req.query`:

```typescript
const codec = createURLCodec(registry);

const query = codec.decode(
    "codec=url-expression&filter=gte(age,'18')&sort=-age",
    { schema: 'user' },
);

app.set('query parser', 'extended'); // required on Express 5

app.get('/users', (req, res) => {
    const query = codec.decode(req.query, { schema: 'user' });
    if (!query) {
        return res.status(400).end();
    }
});
```

::: danger Express 5 needs the extended query parser {#express-5}
Express 5 parses query strings without bracket nesting by default: `page[limit]=10` arrives as one flat key named `page[limit]`, not as `{ page: { limit: '10' } }`. The codec does not recognize such a key, so `page[...]`, `fields[...]` and legacy `filter[...]` parameters are **ignored without an error**, and a request that asked for a filter is answered with unfiltered rows. In a handler that deletes what the filter matches, that is every row.

Set `app.set('query parser', 'extended')` (the Express 4 default) before the first request, or decode the raw query string, which the codec parses itself:

```typescript
const query = codec.decode(req.originalUrl.split('?')[1] ?? '', { schema: 'user' });
```
:::

::: tip Input that isn't URL-shaped
If your input already uses canonical parameter keys (`filters`, `pagination`, …), use a [parser](/packages/parser-simple) directly. MongoDB-style filter documents have their [own parser](/packages/parser-mongo).
:::

### Decoding a subset of parameters

Sometimes only part of a query should apply: a bulk delete, for example, must honor the request's filters but never its pagination. Pass `parameters` to decode only the listed parameters; everything else stays empty and, importantly, schema defaults such as `pagination.maxLimit` do **not** materialize for masked parameters:

```typescript
app.delete('/sessions', (req, res) => {
    const query = codec.decode(req.query, {
        schema: 'session',
        parameters: ['filters'],
    });
    // query.pagination is empty: the schema's maxLimit cannot
    // silently truncate the delete's row selection.
});
```

`groups` and `aggregates` work the other way around: they are decoded **only** when listed (`parameters: ['filters', 'groups', 'aggregates', 'sorts', 'pagination']`) or flagged (`{ groups: true, aggregates: true }`). See [Grouping & Aggregates](/guide/grouping#opting-in).

## Migration dispatch

The v2 codec follows a read-both/write-expression migration:

1. A stamped payload dispatches to its named dialect.
2. An unstamped non-empty string `filter` is parsed as an expression.
3. Any other unstamped defined `filter` (bracket/object input, or an empty `filter=`) is parsed as legacy simple input.
4. An unknown stamped codec throws `CodecError` with `CODEC_UNRESOLVABLE`.

This lets receiving applications upgrade before callers. Existing URLs such as `filter[age]=>=18` continue to decode, while upgraded callers begin producing expressions.

Simple encoding is available temporarily and explicitly:

```typescript
import { URL_SIMPLE_CODEC } from '@rapiq/codec-url';

codec.encode(query, { codec: URL_SIMPLE_CODEC });
// codec=url-simple&filter[age]=>=18
```

`URL_SIMPLE_CODEC` and simple encoding are deprecated for removal in v3.

## What fits on the wire

Every wire dialect expresses a subset of the query AST. Inside that subset, `decode(encode(query))` restores the same query up to scalar normalization (`'5'` returns as `5`). Outside it, encoding throws a typed error instead of changing the query's meaning.

| | [legacy simple](/packages/codec-url#legacy-simple-dialect) | [expression](/packages/codec-url#expression-dialect) |
|---|---|---|
| Wire shape | `filter[age]=>=18` per field | one `filter=and(gte(age,'18'),…)` expression |
| Flat AND filters | ✓ | ✓ |
| `or(...)`, `not(...)`, nested groups | ✗ throws | ✓ |
| Several conditions on one field | ✗ throws | ✓ |
| Commas / simple operator markers in values | ✗ throws | ✓ (quoted) |
| `elemMatch` (incl. the `ITSELF` element marker, wire spelling `$this`) | ✗ throws | ✓ |
| `regex` / `mod` / `exists` | ✗ throws | ✗ throws |
| [`Field.condition`](/guide/schemas#condition-verdicts) (row-scoped fields) | ✗ throws | ✗ throws |
| [`Field.nameSuffixCondition`](/guide/fields#wildcards) (whole-prefix reads) | ✗ throws | ✗ throws |
| [Groups and aggregates](/guide/grouping#on-the-wire) (`group=bucket(createdAt,day)&aggregate=count`) | ✓ | ✓ |

## Schema-aware transport

Use the same registry on both sides and select the schema per operation:

```typescript
const codec = createURLCodec(registry);

const wire = codec.encode(query, { schema: 'user' });
const decoded = codec.decode(wire!, { schema: 'user' });
```

Disallowed keys are dropped or thrown according to the schema, aliases resolve, pagination limits clamp, and filter validators run with parser-exact semantics. Parameters absent from the source query remain absent from the wire.

When validators are asynchronous, use `await codec.encodeAsync(...)` and `await codec.decodeAsync(...)`.

### Typed fields {#typed-fields}

A schema that declares [field types](/guide/schemas#field-types) changes what the schema-aware encoders write, so that `decode(encode(query))` stays exact:

- The expression encoder writes the value of a typed field quoted (`eq(agent,'007')`), since the decoder hands quoted content of a typed field to the cast step as text. Bare values remain a syntax error for every field; only the bare `null` literal is allowed unquoted.
- The simple encoder refuses the text `'null'` (any case) on a typed field (`AdapterError`, `filters:value:null-text`): the bracket dialect reads `null` as a null check on every field, a `string` one included. A null itself encodes as `null`.
- The simple encoder refuses a string with leading or trailing whitespace (`AdapterError`, `filters:value:whitespace`), because the decoder trims it. This applies to untyped fields too, with or without a schema: before, such a value was encoded and silently decoded trimmed.
- A `date` field encodes a `Date` as its ISO string, which decodes back to an equal `Date`; a `{ type: 'string', format: 'date-time' }` field encodes a `Date` as its UTC ISO string too.
- A `json` field encodes text `deserialize` reads back to the same value: a number or boolean as its literal (`eq(payload, 7)` writes `'7'`), a plain string as is (`'John'`), and a string `deserialize` would read as another value (`'7'`, `'true'`, `'null'`, `'"x"'`) as its JSON string literal (`eq(payload, '7')` writes `'"7"'`).
- Aliases resolve before a type is looked up, and the interior of a JSON array column is untyped, as on decode.
- A boolean or number the type refuses but whose text it accepts (`true` on `{ type: 'string', enum: ['true'] }`) is refused (`AdapterError`, `filters:value:type`): on the wire it would arrive as an accepted member.

Without a schema no field is typed, so only the whitespace refusal above applies.

### A sender without the schema {#typed-receiver}

Without a schema, the expression encoder refuses a string a schemaless decode would read as something else (`AdapterError`, `filters:value:text`): `'007'` would return as `7`, `'null'` as a null check, `' John '` trimmed. A sender that holds no schema but knows its receiver types the values can say so, and a receiver can keep the text. One option, `coerce: false`, says both; it is off by default:

```typescript
import { createURLCodec } from '@rapiq/codec-url';
import { defineQuery } from '@rapiq/core';

const codec = createURLCodec();

// every filter operand is written as text; the receiver's field type casts it
codec.encode(defineQuery({ filters: { name: '007' } }), { coerce: false });
// codec=url-expression&filter=eq(name%2C'007')

// operands of untyped fields stay the text the wire carried (the count of `size` stays a number)
codec.decode('filter[name]=007', { coerce: false }); // eq(name, '007')
```

- On `encode`, it applies to both encoders. Numbers and booleans are written as their text, `null` stays the null check, and with a schema a typed field is written as before. What the wire cannot carry is still refused: `NaN` in the expression dialect, and in the simple dialect the text `'null'`, surrounding whitespace, commas and marker collisions.
- On `decode`, it applies to the simple and expression dialects, in the codec and in the parsers themselves (`new SimpleParser(registry).parse(input, { coerce: false })`). The `null` literal stays the null check, the count of `size(tags,'2')` stays a number (it is no field operand), lists and operator markers are read as before, and with a schema a typed field is cast as before. The MongoDB-style dialect reads native values and ignores it.
- `decode(encode(query, { coerce: false }), { coerce: false })` returns string operands unchanged.

A field the receiver leaves untyped is still read by the scalar grammar there, unless it decodes with `coerce: false`: `'007'` arrives as `7` on such a field.

## Next steps

- [Executing Queries](/guide/executing-queries): what the receiver does with the decoded query.
- [@rapiq/codec-url](/packages/codec-url): complete dialect, migration and extension reference.
