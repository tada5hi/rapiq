# @rapiq/codec-url

`@rapiq/codec-url` moves a [`Query`](/guide/query-ast) over a URL boundary. It writes expression filters by default, stamps the wire dialect in-band, and reads both expression and legacy simple-filter payloads during the v2 migration.

```sh
npm install @rapiq/core @rapiq/parser-simple @rapiq/parser-expression @rapiq/codec-url
```

## Usage

```typescript
import { createURLCodec } from '@rapiq/codec-url';

const codec = createURLCodec(schemaRegistry);

const wire = codec.encode(query);
// codec=url-expression&filter=or(eq(name,'John'),gte(age,'18'))

const decoded = codec.decode(wire!, { schema: 'user' });
```

The façade owns both directions. Use `encodeAsync()` and `decodeAsync()` when a schema uses asynchronous filter validators.

For receivers outside rapiq (e.g. strict JSON:API endpoints that reject unknown query parameters), the reserved stamp can be omitted; the output is still recognized structurally on decode:

```typescript
codec.encode(query, { stamp: false });
// filter=or(eq(name,'John'),gte(age,'18'))
```

## Dispatch rules

Encoding uses `url-expression` by default and stamps `codec=url-expression`. Decoding applies these rules in order:

1. A stamped payload dispatches to the named dialect.
2. An unstamped non-empty string `filter` is parsed as an expression.
3. Any other unstamped defined `filter` (bracket/object input, or an empty `filter=` which carries no dialect signal) is parsed as legacy simple input.
4. A payload naming an unknown codec throws `CodecError` with `CODEC_UNRESOLVABLE`.

The dialect identifiers are exported as `URL_EXPRESSION_CODEC` (`'url-expression'`) and `URL_SIMPLE_CODEC` (`'url-simple'`): pass one via `encode(query, { codec })`, or use them for out-of-band content negotiation. The reserved `codec` wire key itself is exported as `CODEC_PARAMETER`.

Input without a filter is dialect-neutral because fields, pagination, relations and sorts share one wire grammar. Structural recognition is supplied by each registered dialect's `detect` hook (see [Custom codecs](#custom-codecs)), so it applies to third-party dialects too.

## Expression dialect

The default filter wire shape is one function-call expression:

```text
codec=url-expression&filter=and(gte(age,'18'),or(eq(status,'active'),eq(status,'pending')))
```

It carries flat filters, repeated fields, nested `and`/`or`/`not` trees and `elemMatch` conditions. Values are quoted, so commas and simple-dialect operator markers retain their literal meaning. Inside an `elemMatch` interior the element itself is addressed by the reserved `$this` marker (core's `ITSELF` constant):

```text
filter=elemMatch(scores,gt($this,'5'))
```

Operators without an expression grammar production (`regex`, `mod` and `exists`) throw a typed unsupported error during encoding rather than changing semantics.

## Legacy simple dialect

Existing clients may continue sending JSON:API-style bracket filters:

```text
filter[age]=>=18&filter[status]=active
```

The v2 decoder recognizes that shape without requiring a codec stamp. Simple encoding remains available only as an explicit, deprecated migration escape hatch:

```typescript
import { URL_SIMPLE_CODEC } from '@rapiq/codec-url';

codec.encode(query, { codec: URL_SIMPLE_CODEC });
// codec=url-simple&filter[age]=>=18
```

The deprecated simple dialect supports flat root-AND filters only. Duplicate same-field conditions, compound filters, and values that collide with its marker grammar throw during encoding.

## Shared URL parameters

| Parameter | URL key | Example |
|---|---|---|
| fields | `fields` | `fields=id,name` / `fields[$root]=id,name&fields[items]=id` |
| filters | `filter` | expression string or legacy bracket fields |
| pagination | `page` | `page[limit]=25&page[offset]=50` |
| relations | `include` | `include=realm,items` |
| sorts | `sort` | `sort=name,-age` |
| groups | `group` | `group=bucket(createdAt,day),scope` ([opt-in on decode](/guide/grouping#opting-in)) |
| aggregates | `aggregate` | `aggregate=count,sum(amount)` (opt-in on decode) |

When root and relation fieldsets encode together, the root field group is spelled with the reserved `$root` token (exported as `URL_FIELDS_ROOT`): `fields[$root]=id,name&fields[items]=id`. A lone root group keeps the bare form (`fields=id,name`). Decoding accepts `$root` and the legacy `__DEFAULT__` spelling written by early 2.0 betas.

The URL keys in the table are exported as the `URLParameter` constants; the reserved `codec` key as `CODEC_PARAMETER`.

Within a dialect's supported subset, `decode(encode(query))` restores the same query up to scalar wire normalization (`'5'` becomes `5`, for example).

## Schema-aware transport

Pass the same `SchemaRegistry` used by the receiver and select a schema per operation:

```typescript
const codec = createURLCodec(registry);

const wire = codec.encode(query, { schema: 'user' });
const decoded = codec.decode(wire!, { schema: 'user' });
```

Allow-lists, aliases, defaults, pagination clamps and filter validation then use parser-exact semantics. Parameters absent from the input query remain absent from the wire.

Both directions accept a `parameters` allow-list to process only a subset of the query. On decode, an unlisted parameter is neither parsed nor defaulted (no `pagination.maxLimit` cap, no `sorts.default`); on encode, only the listed parameters are emitted:

```typescript
const decoded = codec.decode(req.query, {
    schema: 'user',
    parameters: ['filters'],
});
```

Schema-aware encoding validates by piping the output through the schema-bound decoder: a `filters.validate` hook therefore runs once during a schema-aware `encode()` and again when the receiver decodes. Keep validators **idempotent** (re-validating an accepted filter must return it unchanged), or the two sides will disagree about the transported values.

## Reporting what a decode rejected

`formatErrors` normalizes the [trace](/guide/errors#issue-traces) a raised error carries into this codec's response format, with the wire parameter names this package owns (canonical `filters` becomes `filter`, `relations` becomes `include`). The members follow the JSON:API error object, so the output drops straight into an `errors` array:

```typescript
import { isParseError } from '@rapiq/core';
import { formatErrors } from '@rapiq/codec-url';

try {
    const query = codec.decode(req.query, { schema: 'user' });
    // ...
} catch (e) {
    if (!isParseError(e)) {
        throw e; // not a parse failure: see formatClientErrors below
    }

    res.status(400).json({ errors: formatErrors(e.issues, { status: '400' }) });
}
```

A parse failure is not the only error a client causes. `formatClientErrors` takes any thrown value and formats the three client errors: a `ParseError` (through `formatErrors`), an adapter's `KEY_VALUE_INVALID` (an operand the column cannot hold) and an unknown `codec=` stamp (`source.parameter` is `codec`). For anything else it returns `undefined`, so the caller rethrows and a server fault stays a `500`. The build layer's `KEY_VALUE_INVALID`, raised for a query the server built, is not a client error. The decision goes by the error, not by where it was raised: keep a server-side `codec.encode()` (which can fail with the same codes) out of the scope it guards.

```typescript
import { formatClientErrors } from '@rapiq/codec-url';

try {
    const query = codec.decode(req.query, { schema: 'user' });
    if (query) {
        adapter.execute(query);
    }
    // ...
} catch (e) {
    const errors = formatClientErrors(e, { status: '400' });

    if (!errors) {
        throw e;
    }

    res.status(400).json({ errors });
}
```

A trace is a tree of [blemish](https://github.com/tada5hi/blemish) issues, and `formatErrors` renders its **leaves**: what a group stands for is already said by the issues below it, each at the absolute position merging gave it. A decode that raises nothing has no trace: under the default drop policy the query comes back narrowed and silent.

## Custom codecs

Advanced callers can construct `URLCodec`, register a `URLCodecDefinition` (`{ name, encoder, decoder, detect? }`) and choose whether it becomes the default. The optional `detect(payload)` hook lets a dialect claim untagged payloads structurally: hooks are probed in registration order, and a payload no hook claims decodes with the default dialect. Optional async methods fall back to their synchronous counterparts when omitted.
