# Installation

All packages are published independently; install only what your side of the wire needs. `@rapiq/core` is a peer dependency of every other package, so it is always part of the mix.

## Caller (client) side

To build typed queries and encode them as URL query strings:

```sh
npm install @rapiq/core @rapiq/codec-url
```

That's everything a frontend needs. If you only build queries and hand them to an in-process consumer (no URL), `@rapiq/core` alone is enough.

## Receiver (server) side

To decode and validate incoming URL query input (a raw query string or a pre-parsed object like express' `req.query`, which on Express 5 needs the [extended query parser](/guide/wire#express-5)):

```sh
npm install @rapiq/core @rapiq/codec-url
```

Then add the backend that executes queries against your data:

::: code-group

```sh [TypeORM]
npm install @rapiq/adapter-sql @rapiq/adapter-memory @rapiq/adapter-typeorm
```

```sh [Prisma]
npm install @rapiq/adapter-memory @rapiq/adapter-prisma
```

```sh [Drizzle]
npm install @rapiq/adapter-memory @rapiq/adapter-drizzle
```

```sh [Raw SQL]
npm install @rapiq/adapter-sql
```

```sh [In-memory]
npm install @rapiq/adapter-memory
```

:::

The TypeORM, Prisma and Drizzle adapters apply [field conditions](/guide/fields#row-scoped-fields) after the fetch with `@rapiq/adapter-memory`, a required peer of each.

## Optional packages

| Package | Install when… |
|---|---|
| [@rapiq/parser-simple](/packages/parser-simple) | non-URL input already uses canonical parameter keys (`filters`, `pagination`, …) |
| [@rapiq/parser-expression](/packages/parser-expression) | non-URL input contains function-call filter expressions like `and(eq(name, 'John'), gte(age, '18'))` |
| [@rapiq/parser-mongo](/packages/parser-mongo) | you want to accept MongoDB-style filter documents like `{ age: { $gte: 18 } }` |
| [@rapiq/adapter-memory](/packages/adapter-memory) | you want to evaluate a `Query` against in-memory objects, e.g. authorization guards or mock backends |
| [@rapiq/cache](/packages/cache) | you want to cache query results and have the writes that change them invalidate the cache |
| [@rapiq/cache-redis](/packages/cache-redis) | several processes should share that cache through Redis |

Not sure which combination you need? The [package overview](/packages/) walks through the decision.

## Requirements

- **Node.js ≥ 22** for the server-side packages; the client-side packages run in any modern bundler/browser environment.
- **TypeScript** is optional but strongly recommended: typed field paths are a core feature.

## Next steps

- [Quick Start](/guide/quick-start): wire everything together in one walkthrough.
