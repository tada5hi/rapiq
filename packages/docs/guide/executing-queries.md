# Executing Queries

A validated `Query` becomes results through an **adapter**. Five ship with rapiq; pick by where your data lives:

| Adapter | Target | Returns |
|---|---|---|
| [@rapiq/adapter-typeorm](/packages/adapter-typeorm) | TypeORM `SelectQueryBuilder` | mutates the builder in place |
| [@rapiq/adapter-prisma](/packages/adapter-prisma) | Prisma Client | a `findMany` argument object |
| [@rapiq/adapter-drizzle](/packages/adapter-drizzle) | Drizzle relational queries (v1 RQBv2) | a `findMany` config object |
| [@rapiq/adapter-sql](/packages/adapter-sql) | any SQL driver | parameterized SQL fragments |
| [@rapiq/adapter-memory](/packages/adapter-memory) | plain objects & arrays | compiled functions / filtered data |

All five consume the same AST, and they agree on semantics: the records a query selects in memory are the records it selects in the database.

The TypeORM, Prisma and Drizzle adapters each have two runners, `findMany(query)` and `findManyAndCount(query)` (the records plus the number of matches before pagination). A runner is the whole read in one call: it applies the query, fetches, loads the keys of the [key resolvers](/guide/key-resolvers) and hides the values the [field conditions](/guide/fields#row-scoped-fields) deny. Below them, `execute(query)` serializes (or applies) the query and returns `complete`, for a fetch of your own: a transaction, more conditions on the builder, `getManyAndCount()`, `getOne()` (as a one-element array). Fetch the records the ORM maps (entities, model rows), never raw rows: `complete` removes properties by their field names, which a raw row (`activity_name`) does not carry. A stream is collected into an array before it is completed. After such a fetch, finish the records with `complete`, the step the runners take after theirs:

```typescript
const output = adapter.execute(query);
const records = await fetchYourself(output); // your own fetch

// a check of your own reads the records here
await output.complete(records);

respond(records);
```

`complete(records)` works in place: it loads the keys of the key resolvers, hides what the field conditions deny and removes the columns the read selected for the server alone, then resolves to nothing: the records you passed are the result, with their identity kept (an entity stays an instance of its class); respond with them. A check between the fetch and `complete` sees every column the read selected, the [required columns](/guide/fields#required-columns) included, but no served key yet: a check on a served key reads the records once `complete` resolved (or a runner's result), where the keys are mounted; a field condition cannot read one (`fields:condition-key-resolver`). The output's `hydrate` (loading the keys alone) is deprecated in favor of `complete`.

## TypeORM

The most common server setup: the adapter applies filters as parameterized `WHERE` conditions, relations as joins, fields/sorts/pagination as `select`/`orderBy`/`take`+`skip`:

```typescript
import { TypeormAdapter } from '@rapiq/adapter-typeorm';

const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');

const adapter = new TypeormAdapter({
    queryBuilder,
    relations: { joinAndSelect: true },
});

const [entities, total] = await adapter.findManyAndCount(query);
```

The runners run on the bound builder (`getMany()` / `getManyAndCount()`); `query.pagination` holds the applied limit and offset for the response `meta` block. Existing builder state is preserved: rapiq filters are appended with `AND` (under namespaced parameter bindings), and a query without sorts or pagination leaves a caller-owned `ORDER BY`/`take`/`skip` untouched, so tenant or authorization scopes applied to the builder before the call cannot be erased. `adapter.execute(query)` applies the query without fetching and returns that pagination plus `hydrate`. Options (join types, the `onJoin` hook, alias conventions) are on the [package page](/packages/adapter-typeorm).

## Prisma

Prisma takes an argument object rather than a builder, so the adapter is a pure serializer that returns the object and touches nothing:

```typescript
import type { Prisma } from '@prisma/client';
import { PrismaAdapter, defineMetadata } from '@rapiq/adapter-prisma';
import { prisma } from './prisma';

// hand-written, so it works on every Prisma version: Prisma 7 prunes the
// runtime datamodel, and the adapter rejects pruned input typed.
const datamodel = {
    models: [
        {
            name: 'User',
            fields: [
                { name: 'id', kind: 'scalar', type: 'Int', isList: false, isRequired: true },
                { name: 'name', kind: 'scalar', type: 'String', isList: false, isRequired: true },
                { name: 'realm', kind: 'object', type: 'Realm', isList: false, isRequired: false },
            ],
        },
        {
            name: 'Realm',
            fields: [
                { name: 'id', kind: 'scalar', type: 'Int', isList: false, isRequired: true },
                { name: 'name', kind: 'scalar', type: 'String', isList: false, isRequired: true },
            ],
        },
    ],
};

// The adapter needs model facts a Query cannot carry, and each one
// changes what a VALID Prisma filter looks like. A Prisma 6 classic
// build derives them from `{ model: prisma.user }` alone; Prisma 7
// prunes the runtime datamodel, so supply them explicitly as here.
const adapter = new PrismaAdapter<Prisma.UserFindManyArgs>({
    model: prisma.user,
    provider: 'postgresql',
    metadata: defineMetadata(datamodel, 'User'),
});

const [users, total] = await adapter.findManyAndCount(query, {
    base: { where: { realm_id } },  // an application-owned scope, conjoined
});
```

The runners need the `model` binding. `adapter.execute(query)` returns the argument object (`args`), the applied pagination and `complete` for a `prisma.user.findMany(args)` of your own; `adapter.count(query)` answers the pre-pagination total alone. The [Prisma and Drizzle recipe](/guide/recipes/prisma-drizzle) shows the same setup in a complete endpoint, and [@rapiq/adapter-prisma](/packages/adapter-prisma) covers what each metadata fact decides.

Unlike the builder-bound adapters, one `PrismaAdapter` instance is stateless and safely shared across requests. The [package page](/packages/adapter-prisma) covers the provider presets (`mode: 'insensitive'` support) and how negation is rendered exactly despite Prisma's three-valued `NOT`.

## Drizzle

Drizzle's relational queries v2 API (drizzle-orm v1) takes a config object, so this adapter is a pure serializer too:

```typescript
import { DrizzleAdapter, defineMetadata } from '@rapiq/adapter-drizzle';

const adapter = new DrizzleAdapter({
    provider: 'pg',
    metadata: defineMetadata(datamodel, 'users'),
    model: db.query.users,  // binds the runners
});

const [users, total] = await adapter.findManyAndCount(query, {
    base: { where: { realm_id } },  // an application-owned scope, conjoined
});
```

Without the `model` binding the adapter only serializes: `adapter.execute(query)` returns the `config` for a `db.query.users.findMany(config)` of your own, the applied pagination and `complete`.

One `DrizzleAdapter` instance is stateless and safely shared across requests. The [package page](/packages/adapter-drizzle) covers the dialect presets, the table metadata and how negation is rendered exactly despite SQL's three-valued `NOT`.

## Raw SQL

No ORM? `@rapiq/adapter-sql` renders clause fragments you compose into your own statement. Per-database behavior is a small dialect preset (`pg`, `mysql`, `sqlite`, `mssql`, `oracle`):

```typescript
import { Adapter, pg } from '@rapiq/adapter-sql';

const adapter = new Adapter({ ...pg, rootAlias: 'user' });

const fragments = adapter.execute(query);
// {
//     columns: ['"user"."id"', '"user"."name"'],
//     where: '("user"."age" >= $1)',
//     params: [18],
//     orderBy: ['"user"."age" DESC'],
//     limit: 25, offset: 0,
//     relations: ['realm'],
// }
```

Values are always bound as parameters, never interpolated into the SQL string. Composing the final `SELECT` (in particular `FROM`/`JOIN`) stays your job, because it needs knowledge of your table layout. Details: [@rapiq/adapter-sql](/packages/adapter-sql).

## In memory

`@rapiq/adapter-memory` compiles the same query into plain functions: for authorization guards that must agree with the database, filtering already-loaded collections, or mock backends in tests:

```typescript
import { applyQuery, compileQuery } from '@rapiq/adapter-memory';

// one-shot: filter → sort → paginate → project
const { data, total, pagination } = applyQuery(query, users);

// or compile once and reuse
const compiled = compileQuery<User>(query);
compiled.matches(user);   // filters as a predicate -> boolean
compiled.apply(users);    // whole query against a collection
```

Semantics (null handling, string matching, join-row binding) mirror the SQL adapters; see [@rapiq/adapter-memory](/packages/adapter-memory).

## Grouped queries

A query carrying [groups or aggregates](/guide/grouping) answers rows, not records. The record entry points above refuse it; each adapter has a separate grouped entry point (`executeGrouped` on SQL and TypeORM, `applyGroupedQuery` in memory). Prisma and Drizzle refuse grouped queries. See [Executing grouped queries](/guide/grouping#executing).

## One adapter instance per request

SQL and TypeORM adapters accumulate per-call state. Construct them **per request**; the shareable, long-lived part is the options object, not the adapter instance:

```typescript
// module scope: the reusable config
const config = { relations: { joinAndSelect: true } };

// per request
const [entities, total] = await new TypeormAdapter({ ...config, queryBuilder })
    .findManyAndCount(query);
```

The prisma and drizzle serializers, by contrast, are stateless: one shared instance serves every request, as shown above.

## Applying a single parameter

A `Query` with only some parameters set applies just those; the rest are empty and become no-ops:

```typescript
import { Query } from '@rapiq/core';

adapter.execute(new Query({ filters: query.filters }));
```

Each backend also exposes per-parameter building blocks (sub-adapters, `compile*` helpers); see the package pages.

## Next steps

- [Recipes: REST API with Express & TypeORM](/guide/recipes/express-typeorm): the full endpoint.
- [Recipes: Swapping the Backend: Prisma & Drizzle](/guide/recipes/prisma-drizzle): the same endpoint on the serializer adapters.
- [Recipes: Authorization & scoping](/guide/recipes/authorization): injected filters + memory-guard parity.
- [The Query AST](/guide/query-ast): implement an adapter for a new backend.
