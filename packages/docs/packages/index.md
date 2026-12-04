# Package Overview

rapiq is a family of small packages around one shared data structure: the [`Query`](/guide/query-ast). Install only what each side of your application needs; `@rapiq/core` is a peer dependency of everything else.

## The map

| Package | Role |
|---|---|
| [@rapiq/core](/packages/core) | Query AST, `defineQuery` + condition helpers, schema system, parser base classes, errors |
| [@rapiq/parser-simple](/packages/parser-simple) | Parses plain object/array input (URL-query-like "simple" dialect) |
| [@rapiq/parser-expression](/packages/parser-expression) | Parses function-call filter expressions (`and(eq(name, 'John'), …)`) |
| [@rapiq/parser-mongo](/packages/parser-mongo) | Parses MongoDB-style filter documents (`{ age: { $gte: 18 } }`) |
| [@rapiq/codec-url](/packages/codec-url) | URL codec façade; writes expressions and reads expression plus legacy simple filters |
| [@rapiq/adapter-sql](/packages/adapter-sql) | Dialect-agnostic SQL adapter (pg, mysql, sqlite, mssql, oracle presets) |
| [@rapiq/adapter-typeorm](/packages/adapter-typeorm) | Applies a `Query` to a TypeORM `SelectQueryBuilder` |
| [@rapiq/adapter-prisma](/packages/adapter-prisma) | Serializes a `Query` into a Prisma argument object |
| [@rapiq/adapter-drizzle](/packages/adapter-drizzle) | Serializes a `Query` into a Drizzle relational query config |
| [@rapiq/adapter-memory](/packages/adapter-memory) | Evaluates a `Query` against in-memory objects & arrays |
| [@rapiq/adapter-kit](/packages/adapter-kit) | Shared building blocks for adapter authors (key-value sources); the adapters depend on it, applications never import it |
| [@rapiq/cache](/packages/cache) | Tag-invalidated result cache: tag versions over one logical clock, a memory driver, the driver contract (experimental, `0.x`) |
| [@rapiq/cache-redis](/packages/cache-redis) | Redis driver for `@rapiq/cache` (atomic Lua steps over `ioredis`; experimental, `0.x`) |

## Which packages do I need?

**A frontend that builds and sends queries:**

```sh
npm install @rapiq/core @rapiq/codec-url
```

**An HTTP API backed by TypeORM:**

```sh
npm install @rapiq/core @rapiq/codec-url @rapiq/adapter-sql @rapiq/adapter-typeorm
```

**An HTTP API backed by Prisma:**

```sh
npm install @rapiq/core @rapiq/codec-url @rapiq/adapter-prisma
```

**An HTTP API backed by Drizzle:**

```sh
npm install @rapiq/core @rapiq/codec-url @rapiq/adapter-drizzle
```

**An HTTP API composing SQL by hand:**

```sh
npm install @rapiq/core @rapiq/codec-url @rapiq/adapter-sql
```

**Something in-process (guards, tests, mock backends):**

```sh
npm install @rapiq/core @rapiq/adapter-memory
```

Then add per feature:

- MongoDB-style filter documents (e.g. JSON bodies) → [@rapiq/parser-mongo](/packages/parser-mongo)
- non-URL canonical object input → [@rapiq/parser-simple](/packages/parser-simple) directly
- caching query results, invalidated by the writes that change them → [@rapiq/cache](/packages/cache), plus [@rapiq/cache-redis](/packages/cache-redis) for a store shared between processes

## Dependency layers

<PackageLayers />

All packages are ESM-only, ship TypeScript types, and share the same export shape (single entry point). The one addition is `@rapiq/cache/typeorm`, the TypeORM write side of the cache, kept behind its own entry so the root types never import from the optional `typeorm` peer.
