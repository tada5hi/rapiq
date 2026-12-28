<p align="center">
  <img src=".github/assets/logo.svg" alt="rapiq" width="120">
</p>

<h1 align="center">rapiq</h1>

<p align="center">
  <b>Typed REST queries: build, transport, validate, execute.</b><br>
  Rapiq (<b>R</b>est <b>Api</b> <b>Q</b>uery) builds an efficient interface between applications:<br>
  browser&nbsp;↔&nbsp;API just as well as service&nbsp;↔&nbsp;service. It defines a scheme for the request, but <b>not</b> for the response.
</p>

<p align="center">
  <a href="https://github.com/Tada5hi/rapiq/actions/workflows/main.yml"><img src="https://github.com/Tada5hi/rapiq/actions/workflows/main.yml/badge.svg" alt="CI"></a>
  <a href="https://codecov.io/gh/tada5hi/rapiq"><img src="https://codecov.io/gh/tada5hi/rapiq/branch/master/graph/badge.svg?token=QFGCsHRUax" alt="codecov"></a>
  <a href="https://snyk.io/test/github/Tada5hi/rapiq"><img src="https://snyk.io/test/github/Tada5hi/rapiq/badge.svg" alt="Known Vulnerabilities"></a>
  <a href="https://conventionalcommits.org"><img src="https://img.shields.io/badge/Conventional%20Commits-1.0.0-%23FE5196?logo=conventionalcommits&logoColor=white" alt="Conventional Commits"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://rapiq.dev"><b>Documentation</b></a>
  ·
  <a href="https://rapiq.dev/guide/quick-start">Getting Started</a>
  ·
  <a href="https://rapiq.dev/guide/">Guide</a>
</p>

---

> [!NOTE]
> If you find rapiq useful, please consider giving it [a star on GitHub](https://github.com/tada5hi/rapiq). Thanks! ⭐

## Why rapiq?

Every REST list endpoint answers the same five questions: which **fields**, which **filters**,
which **relations**, which **page**, which **order**. rapiq turns them into one typed pipeline
instead of ad-hoc string parsing.

| | Without rapiq | With rapiq |
|---|---|---|
| 🧭 **Typed end to end** | Query strings are put together by hand; a renamed field breaks them silently | Every field path in `defineQuery<User>` is checked against the record type, and condition helpers (`eq`, `gte`, `and`, `or`, …) replace magic value strings |
| 🛡️ **The receiving side has the last word** | Each handler checks `req.query` in its own way | A `Schema` declares what a caller may request per parameter (allow-lists, defaults, mappings). Invalid input is dropped or rejected according to the parser dialect and schema policy, and server conditions (`query.filters.and(...)`) remain conjuncts alongside caller input |
| 🔁 **Loss-free transport** | The two sides can read the same string differently | Within each codec dialect, `decode(encode(query))` restores the same query; outside its subset, encoding fails with a typed error instead of silently changing semantics |
| 🔌 **Any backend** | Filter code is written against one ORM | The same AST runs as parameterized SQL (Postgres, MySQL, SQLite, MSSQL & Oracle presets), on a TypeORM `SelectQueryBuilder`, through Prisma or Drizzle, or over in-memory data |
| 📦 **Composable packages** | Parsing, validation and data access end up in one place | No monolith: install only what each side needs; `@rapiq/core` is the single shared foundation |

The two ends are just applications. A browser querying an API is the common case, but services compose the same way:
an API gateway, for instance, validates an incoming query against its own schema, scopes it
(`query.filters.and(...)`) and re-encodes it for the upstream service.

## Installation

Install only what each side needs. `@rapiq/core` is the shared foundation the other packages build on.

```bash
# both applications: build and encode, or decode and validate
npm install @rapiq/core @rapiq/codec-url

# receiving application: plus the adapter for your data
npm install @rapiq/adapter-memory
npm install @rapiq/adapter-typeorm @rapiq/adapter-sql @rapiq/adapter-memory
npm install @rapiq/adapter-prisma @rapiq/adapter-memory
npm install @rapiq/adapter-drizzle @rapiq/adapter-memory
```

The [installation guide](https://rapiq.dev/guide/installation) covers plain SQL, the optional parsers and the runtime
requirements.

## Usage

One query, from the caller all the way to your data. Both sides share the same record types:

```typescript
type Realm = { id: string, name: string };
type User = { id: number, name: string, email: string, age: number, realm: Realm };
```

### 1. Build 🔧 <sub>calling application</sub>

[`defineQuery`](https://rapiq.dev/guide/building-queries) takes typed input and returns a
[Query](https://rapiq.dev/guide/query-ast) AST: no magic value strings, every path checked against `User`.

```typescript
import { defineQuery } from '@rapiq/core';
import { createURLCodec } from '@rapiq/codec-url';

const query = defineQuery<User>({
    fields: ['id', 'name'],
    filters: { age: { $gte: 18 } },
    relations: ['realm'],
    sorts: '-id',
    pagination: { limit: 20 },
});

await fetch(`/users?${createURLCodec().encode(query)}`);
```

**⬇ over the wire** <sub>self-described, so the receiver knows how to read it</sub>

```
codec=url-expression&fields=id,name&filter=gte(age,'18')&page[limit]=20&include=realm&sort=-id
```

### 2. Validate 🛡️ <sub>receiving application</sub>

A [Schema](https://rapiq.dev/guide/schemas) is the allow-list: it decides what a caller may
ask for, per parameter.

```typescript
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import { createURLCodec } from '@rapiq/codec-url';

const registry = new SchemaRegistry();

registry.add(defineSchema<Realm>({
    name: 'realm',
    fields: { allowed: ['id', 'name'] },
}));

registry.add(defineSchema<User>({
    name: 'user',
    fields: { allowed: ['id', 'name', 'email'] },
    filters: { allowed: ['id', 'name', 'age'] },
    relations: { allowed: ['realm'] },
    sorts: { allowed: ['id', 'name'] },
    pagination: { maxLimit: 20 },
    schemaMapping: { realm: 'realm' },
}));

// accepts a raw query string or a pre-parsed object (express req.query)
const query = createURLCodec(registry).decode(req.query, { schema: 'user' });
```

> **Express 5**: call `app.set('query parser', 'extended')`. The default parser does not nest brackets, so `page[limit]=10` or `filter[id]=1` would be ignored without an error. See [Queries over the Wire](https://rapiq.dev/guide/wire#express-5).

Anything the schema does not allow never reaches step 3: it is dropped or rejected, per the
schema's failure policy.

**⬇ handed to an adapter**

### 3. Execute 🔌 <sub>any backend</sub>

An adapter runs the validated query where your data lives. A database is optional, and steps 1 and 2
stay the same whichever you pick:

| Your data | Adapter | What it does |
|---|---|---|
| Arrays & objects | [@rapiq/adapter-memory](packages/adapter-memory) | Filters, sorts, paginates and projects plain records |
| TypeORM | [@rapiq/adapter-typeorm](packages/adapter-typeorm) | Applies the query to a `SelectQueryBuilder` and runs it |
| Prisma | [@rapiq/adapter-prisma](packages/adapter-prisma) | Builds the `findMany` arguments and runs them |
| Drizzle | [@rapiq/adapter-drizzle](packages/adapter-drizzle) | Builds the relational query config and runs it |
| Any SQL driver | [@rapiq/adapter-sql](packages/adapter-sql) | Renders parameterized SQL fragments |

**In memory**, with nothing else to set up:

```typescript
import { applyQuery } from '@rapiq/adapter-memory';

// total: the number of matches before pagination
const { data, total } = applyQuery(query, users);
```

**With an ORM**, here TypeORM:

```typescript
import { TypeormAdapter } from '@rapiq/adapter-typeorm';

const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');
const adapter = new TypeormAdapter({ queryBuilder, relations: { joinAndSelect: true } });

const [entities, total] = await adapter.findManyAndCount(query);
```

Conditions already on the query builder, such as a tenant scope, are kept: rapiq's filters are added with
`AND`, and their values are passed as parameters, never concatenated into the statement.

The Prisma and Drizzle adapters have the same `findManyAndCount(query)`; the
[Prisma & Drizzle recipe](https://rapiq.dev/guide/recipes/prisma-drizzle) shows their setup.

<details>
<summary><b>The complete Express + TypeORM endpoint</b></summary>

<br>

Assumes [express](https://www.npmjs.com/package/express) and
[typeorm](https://www.npmjs.com/package/typeorm) are installed, with `User` and `Realm` declared as
TypeORM entities and the `registry` from step 2 in scope.

```typescript
import { Request, Response } from 'express';
import { createURLCodec } from '@rapiq/codec-url';
import { TypeormAdapter } from '@rapiq/adapter-typeorm';
// your app's TypeORM DataSource instance
import { dataSource } from './data-source';

const codec = createURLCodec(registry);

/**
 * Get many users.
 *
 * Request example
 * - url: /users?codec=url-expression&page[limit]=10&include=realm&filter=eq(id,'1')&fields=id,name
 */
export async function getUsers(req: Request, res: Response) {
    // map the URL wire names (filter, page, include, ...) to their canonical
    // parameters and validate against the schema allow-lists.
    const query = codec.decode(req.query, { schema: 'user' });
    if (!query) {
        return res.status(400).end();
    }

    const queryBuilder = dataSource
        .getRepository(User)
        .createQueryBuilder('user');

    const adapter = new TypeormAdapter({
        queryBuilder,
        relations: { joinAndSelect: true },
    });
    const [entities, total] = await adapter.findManyAndCount(query);

    return res.json({
        data: entities,
        meta: {
            total,
            limit: query.pagination.limit,
            offset: query.pagination.offset,
        },
    });
}
```

A request that breaks the contract can throw a typed error with one issue per violation; the
[Express recipe](https://rapiq.dev/guide/recipes/express-typeorm#_3-client-errors) turns it into a `400` response.

</details>

## Recipes

The recipes build one small users API, layer by layer. Read them in order, or pick the one you need:

| You want to | Recipe |
|---|---|
| Build a filterable, sortable, paginated list endpoint | [Express & TypeORM](https://rapiq.dev/guide/recipes/express-typeorm) |
| Receive a validated query as a controller argument | [NestJS](https://rapiq.dev/guide/recipes/nest) ([runnable example](examples/nest)) |
| Use the same endpoint with another ORM | [Prisma & Drizzle](https://rapiq.dev/guide/recipes/prisma-drizzle) |
| Combine search, sort and page controls into one typed query in the frontend | [Type-safe frontend queries](https://rapiq.dev/guide/recipes/frontend) |
| Offer a `POST` search endpoint that takes JSON filters | [MongoDB-style search](https://rapiq.dev/guide/recipes/mongo-search) |
| Limit users to their own records, or hide a column on some rows | [Authorization & scoping](https://rapiq.dev/guide/recipes/authorization) |
| Test an endpoint's queries without a database | [Testing with the memory adapter](https://rapiq.dev/guide/recipes/testing-memory) |

The guide covers more specific cases:

- **Show counts per day or status on a dashboard:** [grouping & aggregates](https://rapiq.dev/guide/grouping)
- **Return a field that is not a column**, such as a computed full name or a value from another service: [key resolvers](https://rapiq.dev/guide/key-resolvers)
- **Reuse a JSON Schema you already have**, for example from zod, to check filter values: [field types](https://rapiq.dev/guide/schemas#field-types-json-schema)
- **Cache a list until one of its records changes** (experimental): [result caching](https://rapiq.dev/guide/cache)

## Packages

| Package | Purpose |
|---|---|
| [@rapiq/core](packages/core) | Query AST, typed build layer (`defineQuery`, condition helpers, `mergeQueries`), schema system & registry |
| [@rapiq/parser-simple](packages/parser-simple) | Parses plain object/array input (the "simple" dialect) into a `Query` |
| [@rapiq/parser-expression](packages/parser-expression) | Parses filter expressions like `and(eq(name, 'John'), gte(age, '18'))` |
| [@rapiq/parser-mongo](packages/parser-mongo) | Parses MongoDB-style filter documents like `{ age: { $gte: 18 } }` |
| [@rapiq/codec-url](packages/codec-url) | URL query-string codec; writes expression filters and reads expression and simple bracket filters |
| [@rapiq/adapter-sql](packages/adapter-sql) | Dialect-agnostic SQL adapter (pg, mysql, sqlite, mssql & oracle presets) |
| [@rapiq/adapter-typeorm](packages/adapter-typeorm) | Applies a parsed `Query` to a TypeORM `SelectQueryBuilder` |
| [@rapiq/adapter-prisma](packages/adapter-prisma) | Serializes a parsed `Query` into a Prisma argument object |
| [@rapiq/adapter-drizzle](packages/adapter-drizzle) | Serializes a parsed `Query` into a Drizzle relational query config |
| [@rapiq/adapter-memory](packages/adapter-memory) | Evaluates a parsed `Query` against in-memory objects & arrays |
| [@rapiq/adapter-kit](packages/adapter-kit) | Shared building blocks for adapter authors; the adapters depend on it, applications never import it |
| [@rapiq/cache](packages/cache) | Tag-invalidated result cache for query results, with a memory driver (experimental, `0.x`) |
| [@rapiq/cache-redis](packages/cache-redis) | Redis driver for `@rapiq/cache` (experimental, `0.x`) |

## Parameters

The query scheme is based on the [JSON-API](https://jsonapi.org/format/) specification:

| Parameter | URL name | Description |
|---|---|---|
| `fields` | `fields` | Return only specific resource fields or extend the default selection. |
| `filters` | `filter` | Filter the resources, according to specific criteria. |
| `relations` | `include` | Include related resources of the primary resource. |
| `pagination` | `page` | Limit the number of resources returned from the entire collection. |
| `sorts` | `sort` | Sort the resources according to one or more keys in asc/desc direction. |
| `groups` | `group` | Group the resources by columns or UTC time buckets (opt-in, [docs](https://rapiq.dev/guide/grouping)). |
| `aggregates` | `aggregate` | Count or sum per group (opt-in). |

## License

Made with 💚

Published under [MIT License](./LICENSE).
