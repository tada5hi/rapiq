# Testing

## Setup

- **Runner**: Vitest 5 (native TS via Vite/esbuild, no transform config needed)
- **Test location**: `packages/<pkg>/test/unit/**/*.spec.ts`
- **Config**: `packages/<pkg>/test/vitest.config.ts` (one per package; `globals: true`, v8 coverage)
- **Fixtures**: `packages/<pkg>/test/data/` (shared schemas, record types)

## Running Tests

```bash
npm run typecheck                                 # all workspace sources, tests and tsdown configs
npm run typecheck --workspace=packages/core       # focused source/test check
npm run test                                      # all packages via nx run-many
npm run test --workspace=packages/core            # single package
npm run test --workspace=packages/core -- -t "filters"   # filter by test name
npm run test:coverage --workspace=packages/core   # with coverage
```

Run `npm run build` before tests and package test typechecks: they resolve workspace exports from `dist/`. Prisma's typecheck generates its fixture clients without connecting to a database.

Vitest sets `NODE_ENV=test` automatically. Nx caches `test` targets — pass `--skip-nx-cache` to `npx nx run-many -t test` if you suspect stale results.

## Test Layers

### Unit Tests

Default tests need no external servers. TypeORM tests include live in-memory SQLite queries as well as unconnected query-builder tests.

### Policy Property Suite

The private workspace package `@rapiq/conformance` (`packages/conformance`, test sources only, never published) generates schema graphs and requests with fast-check and checks every parsed filters and fields key against a plain-data oracle of the documented schema rules, in all three dialects through `parse` and `parseAsync`; a third property checks that the dialects agree with each other. Sorts and relations have no property; regression specs in the parser packages cover them. `packages/conformance/README.md` owns its `test/` layout. Run it with `npm run test --workspace=packages/conformance` or `npx nx run @rapiq/conformance:test`; its `build` only type-checks the test sources. `RAPIQ_PROPERTY_RUNS` sets the runs per property (default 200, well under a second; every property also asserts that at least one run parsed a non-empty output, so it cannot turn vacuous), and a failure prints its shrunk counterexample with the `seed` and `path` to replay through `RAPIQ_PROPERTY_SEED` and `RAPIQ_PROPERTY_PATH`. Long runs (e.g. `RAPIQ_PROPERTY_RUNS=20000`) exceed the default 5 s test timeout: pass `--testTimeout=0`. The nightly `.github/workflows/conformance.yml` (cron and `workflow_dispatch`) runs it with `RAPIQ_PROPERTY_RUNS=5000`.

### Engine Tests

`npm run test:db --workspace=packages/adapter-typeorm` runs `.db.spec.ts` on SQLite by default, or MySQL/PostgreSQL with `DB_TYPE=mysql|postgres` and `DB_DATABASE` plus connection settings. The suite recreates its schema: use a dedicated disposable database.

`npm run test:db --workspace=packages/adapter-prisma` generates fixture clients and runs Prisma against SQLite, or PostgreSQL with `DB_TYPE=postgres`. Anchored literal tests compare actual engine results with `@rapiq/adapter-memory`. The Prisma and TypeORM suites must not share a persistent database concurrently.

`npm run test --workspace=packages/cache-redis` runs against a live Redis at `REDIS_URL` (default `redis://127.0.0.1:6379`). It takes database 15, flushes it before every case and runs its files sequentially, since they share that database. With no Redis answering, every case that needs one skips and says so; only the construction checks that never touch the server still run. Set `REDIS_REQUIRED=1` to make an unreachable Redis FAIL the suite instead (`isRedisAvailable` in `test/utils/redis.ts` throws): CI's `tests` job starts a `redis:7-alpine` service and sets it on the test step, so a broken service or a wrong URL cannot turn the job green. The release workflow does not set it. The same file, `packages/cache/test/unit/driver/contract.ts`, pins the `ICacheDriver` semantics for the memory driver and, through a virtual-clock subclass, for Redis.

Specs typically `describe` the module under test by source path:

```typescript
describe('src/utils/*.ts', () => {
    it('should expand object paths', () => { ... });
});
```

## Test Helpers & Fixtures

- `test/data/type.ts` — shared record types (`User`, `Realm`, `Item`) used as the generic `RECORD` in schemas and parsers.
- `test/data/schema.ts` — `defineSchema<User>(...)` fixtures plus a populated `SchemaRegistry`; parser tests import these instead of redefining schemas inline.
- Parser specs instantiate the real parser classes with the fixture registry — no mocking of core classes.

## Testing Philosophy

Tests should assert *expected* behavior based on the documented query semantics (JSON-API style parameters, schema allow-lists) — not merely confirm what the implementation currently does. If a test fails, it may surface a real bug rather than a test error.

**Prefer real instances over mocks.** Core classes (`Query`, `Schema`, `SchemaRegistry`, parsers, adapters) are cheap to construct; build real object graphs from `test/data/` fixtures instead of using `vi.fn()` / `vi.mock()`. Globals (`describe`/`it`/`expect`/`vi`) are enabled via `globals: true`, so specs need no imports from `vitest`.

## CI Pipeline

GitHub Actions (`.github/workflows/main.yml`) on pushes/PRs to `develop`, `master`, `next`, `beta`, `alpha`:

1. **install** (the contributor Node version in AGENTS.md, shared composite action `.github/actions/install`)
2. **build** (`.github/actions/build`, Nx dependency-ordered)
3. **test** (source/test type-checking, then coverage) and **lint** as separate jobs (after build)

Coverage is reported to Codecov.

## Writing New Tests

1. Place spec files in `packages/<pkg>/test/unit/` with the `.spec.ts` extension (mirror the `src/` subdirectory you're testing).
2. Reuse or extend the fixtures in `test/data/` rather than defining one-off schemas.
3. Run `npm run test --workspace=packages/<pkg>` to verify.
