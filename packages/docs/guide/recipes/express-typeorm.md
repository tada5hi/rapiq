# REST API with Express & TypeORM

*Chapter 3 of the [recipes storyline](/guide/recipes/): the server baseline of the realm/user API, receiving what [the frontend chapter](/guide/recipes/frontend) sends. Next: [swapping the backend for Prisma or Drizzle](/guide/recipes/prisma-drizzle).*

The complete, production-shaped list endpoint: schemas in one module, a decoder shared across handlers, per-request adapters, a `meta` block in the response and clean `400`s for contract violations.

## Project layout

```txt
src/
├── schema.ts        # schemas + registry (one place for the whole contract)
├── codec.ts         # shared URL codec
├── errors.ts        # client errors become 400s
├── routes/users.ts  # the endpoint
└── app.ts           # express setup
```

## 1. The contract

```typescript
// src/schema.ts
import { SchemaRegistry, defineSchema } from '@rapiq/core';
import type { Realm, User } from './entities';

export const registry = new SchemaRegistry();

registry.add(defineSchema<Realm>({
    name: 'realm',
    fields: { allowed: ['id', 'name'] },
    filters: { allowed: ['id', 'name'] },
}));

registry.add(defineSchema<User>({
    name: 'user',
    fields: {
        allowed: ['id', 'name', 'email', 'age'],
        default: ['id', 'name'],
    },
    // realm.* filters are judged by the realm schema
    filters: { allowed: ['id', 'name', 'age'] },
    relations: { allowed: ['realm'] },
    sorts: {
        allowed: ['id', 'name', 'age'],
        default: { id: 'DESC' },
    },
    pagination: { maxLimit: 50 },
    schemaMapping: { realm: 'realm' },
    throwOnFailure: true,   // contract violations become 400s instead of silent drops
}));
```

`throwOnFailure` controls fields, relations, sorts, pagination and legacy simple filters. Expression filters already reject contract violations precisely. See [drop vs. throw](/guide/schemas#failure-behavior-drop-vs-throw).

## 2. The codec

```typescript
// src/codec.ts
import { createURLCodec } from '@rapiq/codec-url';
import { registry } from './schema';

export const codec = createURLCodec(registry);
```

The codec is stateless between calls; share one instance across all routes.

## 3. Client errors

Three rapiq errors are the client's fault: a `ParseError` (the request breaks the contract), an adapter's `KEY_VALUE_INVALID` (an operand the column cannot hold, such as `filter[realm.id]=abc` when realm ids are uuids) and an unknown `codec=` stamp. Exactly these carry an [issue trace](/guide/errors#issue-traces), so one error middleware answers an error with issues with a `400` for every route:

```typescript
// src/errors.ts
import type { ErrorRequestHandler } from 'express';
import { isBaseError } from '@rapiq/core';
import { formatIssues } from '@rapiq/codec-url';

export const rapiqErrorHandler : ErrorRequestHandler = (err, req, res, next) => {
    if (!isBaseError(err) || err.issues.length === 0) {
        return next(err); // a server fault stays a 500
    }

    // every violation of the request, not just the first one
    return res.status(400).json({ errors: formatIssues(err.issues, { status: '400' }) });
};
```

Register it after the routes, and enable the extended query parser:

```typescript
// src/app.ts
import express from 'express';
import { rapiqErrorHandler } from './errors';
import { getUsers } from './routes/users';

export const app = express();

// Express 5 no longer nests page[limit]=10 by default, and the codec would ignore it
app.set('query parser', 'extended');

app.get('/users', getUsers);
app.use(rapiqErrorHandler);
```

::: warning
Without the `query parser` line, Express 5 answers `?filter[age]=>=18` and `?page[limit]=500` as if they were not there. See [Queries over the Wire](/guide/wire#express-5).
:::

Express 5 hands an error thrown by an async route to the error middleware; on Express 4, catch it in the route and call `next(e)`.

## 4. The endpoint {#_3-the-endpoint}

```typescript
// src/routes/users.ts
import type { Request, Response } from 'express';
import { TypeormAdapter } from '@rapiq/adapter-typeorm';
import { dataSource } from '../data-source';
import { codec } from '../codec';
import { User } from '../entities';

const adapterConfig = { relations: { joinAndSelect: true } };

export async function getUsers(req: Request, res: Response) {
    // a client error thrown here or by the adapter reaches the
    // error middleware and becomes a 400
    const query = codec.decode(req.query, { schema: 'user' });
    if (!query) {
        return res.status(400).json({ error: 'Invalid query input.' });
    }

    const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');

    // adapter & builder are per-request; the config object is shared
    const adapter = new TypeormAdapter({ ...adapterConfig, queryBuilder });

    // applies the query, fetches, loads served keys, applies field conditions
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

`findManyAndCount` is the whole read. For a fetch of your own (`getManyAndCount()`, `getOne()`, more conditions on the builder), `adapter.execute(query)` applies the query and returns `complete`, which finishes the entities of your fetch in place (fetch entities, not raw rows: the pass removes entity properties); see [executing queries](/guide/executing-queries).

## What clients can now do

```txt
GET /users                                            defaults: id+name, sorted -id, limit 50
GET /users?filter[age]=>=18&sort=-age                 filtered & sorted
GET /users?include=realm&fields[realm]=name           relation + sparse fields
GET /users?page[limit]=10&page[offset]=20             paged; a limit above 50 is a 400
GET /users?filter[secret]=x                           400: key not allowed
```

## Variations

- **Scope by the authenticated user**: add a server filter conjunct; see [Authorization & Scoping](/guide/recipes/authorization).
- **No TypeORM**: the next chapter, [Swapping the Backend: Prisma & Drizzle](/guide/recipes/prisma-drizzle), keeps the contract, codec and routes of this recipe and changes only the execute layer. For raw SQL, swap the adapter for [`@rapiq/adapter-sql`](/packages/adapter-sql) fragments; the decode half stays identical either way.
- **Migrate old clients gradually**: the codec writes expressions but continues to recognize legacy bracket-filter input; see [Queries over the Wire](/guide/wire).
