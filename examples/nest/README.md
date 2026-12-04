# rapiq NestJS example

A runnable NestJS + TypeORM app serving one rapiq-powered list endpoint, `GET /users`. It is the code of the [REST API with NestJS](https://rapiq.dev/guide/recipes/nest) recipe, wired into a real application and covered by request tests.

## What it shows

- `src/schema.ts`: the contract; which fields, filters, relations, sorts and page sizes a client may request.
- `src/rapiq/`: the Nest glue. `@RapiqQuery('user')` hands the raw query string to `RapiqQueryPipe`, which decodes it against the schema. `RapiqExceptionFilter` answers errors caused by the client (contract violations, an operand the column cannot hold, an unknown codec stamp) with a `400` listing every rejected key; everything else stays a `500`.
- `src/users/users.controller.ts`: applies the validated query to a TypeORM query builder with `@rapiq/adapter-typeorm` and returns `data` plus a `meta` block.

The database is in-memory SQLite, seeded on startup with two realms and four users.

## Run it

The example is a workspace of the rapiq monorepo and uses the local packages. From the repository root:

```bash
npm install
npx nx run @rapiq/example-nest:build    # builds the rapiq packages first
npm run start --workspace=examples/nest # http://localhost:3000/users
npm run test --workspace=examples/nest
```

`PORT` changes the port. Pass `-g` to curl so it leaves the brackets alone:

```bash
curl -g 'http://localhost:3000/users?filter[age]=>=18&sort=-age'
```

| Request | Result |
|---|---|
| `/users` | defaults: `id` + `name`, sorted `-id`, limit 50 |
| `/users?filter[age]=>=18&sort=-age` | filtered and sorted |
| `/users?filter[realm.name]=tenant` | filtered through the relation |
| `/users?include=realm&fields[realm]=name` | relation with sparse fields |
| `/users?page[limit]=2&page[offset]=2` | paged |
| `/users?page[limit]=100` | `400`: above the maximum of 50 |
| `/users?filter[email]=x` | `400`: key not allowed |
| `/users?filter[realm.id]=abc` | `400`: not a uuid |

## Using it in your own app

Copy `src/rapiq/` and adapt `src/schema.ts` to your entities. The decorator and the pipe do not depend on TypeORM: with Prisma or Drizzle only the controller body changes, see the recipe.
