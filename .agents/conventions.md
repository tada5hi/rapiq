# Conventions

## Tooling

| Tool            | Purpose                                                              |
|-----------------|----------------------------------------------------------------------|
| Nx 22           | Task orchestration & caching (`build`, `test`, `lint`; build depends on `^build`) |
| tsdown 0.22     | Bundle + dts per package (`build:js`); ESM-only `dist/index.mjs` + `dist/index.d.mts`; per-package `tsdown.config.ts` |
| tsc 6           | Type-check only (`--noEmit`, `build:types`, src-scoped `tsconfig.build.json` per package) |
| ESLint 10       | Flat config (`eslint.config.mjs`) via `@tada5hi/eslint-config` + `typescript-eslint` |
| Vitest 5        | Tests (see [testing.md](testing.md))                                 |
| husky           | `commit-msg` hook runs commitlint                                   |
| release-please  | Automated versioning/changelogs (workspaces plugin, updates peer deps) |
| pkg-pr-new      | Preview package publishing for PRs                                   |

## Workflow

- After making changes, **build the affected package** (`npx nx run @rapiq/<pkg>:build`) and **run the linter** on changed files.
- `npx nx run @rapiq/<pkg>:build` **swallows a `build:types` failure** and still reports a
  successful run with a duration. A change that breaks type-checking therefore reads as green.
  Verify with `cd packages/<pkg> && npx tsc --noEmit -p tsconfig.build.json`, or pass
  `--verbose` to see the compiler output. Remember Nx builds dependents from `dist/`, so a stale `@rapiq/core` build breaks downstream type-checking.
- When changing `@rapiq/core` public API, check all downstream packages (parser-simple, parser-expression, sql, typeorm, codec-url) — they peer-depend on it.
- User-facing behavior changes should be reflected in `packages/docs/guide/` and, if relevant, the root `README.md`.

## Code Style

- **Module format**: ESM source; ESM-only build output (`"type": "module"`, no CJS).
- **Indentation**: 4 spaces.
- **Linting**: `@tada5hi/eslint-config` (flat); locally disabled rules: `class-methods-use-this`, `no-continue`, `no-shadow`, `no-use-before-define`, `no-useless-constructor` (see root `eslint.config.mjs`).
- Every source file starts with the copyright header block (copy it from a neighboring file).
- Protected members of exported classes are the subclassing contract. Mark a protected helper that is not meant for subclassers `@internal`: `stripInternal` drops it from the published declarations. Never mark a member another package overrides or calls (adapter-typeorm overrides adapter-sql's key-value hooks).
- **Prose & Markdown**: do not use em dashes (`—`) or en dashes (`–`) in written text (`README.md`, docs pages, code comments, commit/PR bodies). Reach for a colon when a clause explains or introduces, a semicolon or a full stop between independent clauses, or commas/parentheses for an aside. This keeps the READMEs especially consistent.

## Reach for the Existing Helper

Before writing a type guard, a path manipulation or an inline error string, look in
`packages/core/src/utils/` and the package barrel. The repo has been bitten repeatedly by
hand-rolled versions of helpers that already exist, and the hand-rolled version is usually
subtly weaker (it misses escaped dots, or class identity across duplicated modules).

| Reach for | Instead of | Why the hand-rolled version is worse |
|---|---|---|
| `isObject(x)` | `typeof x === 'object' && x !== null` | also excludes arrays |
| `isFilter` / `isFilters` / `isCondition` | `instanceof Filter` / `Filters` | `instanceof` breaks across two copies of a package |
| `isBaseError` / `isParseError` | `instanceof ParseError` | same, and a missed catch turns a 400 into a 500 |
| `toIssuePath(key)` / `pathToArray` (pathtrace) | `key.split('.')` | a segment carrying an escaped dot is not torn in half |
| `arrayToPath(segments)` (pathtrace) | `segments.join('.')` | re-escapes segments that need it |
| `parseKey` / `stringifyKey` | ad-hoc `lastIndexOf('.')` splitting | one grammar for `path`/`name`/`group` |
| `normalizeParameter(p)` | `p === 'sort' ? 'sorts' : p` | one place owns the deprecated alias |
| `ErrorMessage.*` builders | an inline template string | the thrown message and the recorded issue cannot drift |
| `ObjectLiteral` | `object`, or an inline `Record<string, any>` | one spelling across the codebase |

The same applies in reverse: a predicate or string helper written twice belongs in `utils/`
with the others, exported from the barrel.

## Naming Conventions

| Pattern | When to use | Examples |
|---------|-------------|----------|
| `I*` interface prefix | Behavioral contracts implemented by classes | `IQuery`, `IFilterVisitor`, `IRootAdapter` |
| Plural/singular class pairs | Collection node vs single record node | `Filters`/`Filter`, `Sorts`/`Sort`, `Fields`/`Field` |
| `define*` factories | Public construction helpers returning class instances | `defineSchema`, `defineFieldsSchema` |
| `Base*` | Abstract shared base classes | `BaseParser`, `BaseSchema`, `BaseError` |
| Dialect/backend prefix | Per-package implementations of core interfaces | `SimpleFiltersParser`, `ExpressionParser`, `TypeormAdapter` |
| UPPER_SNAKE const objects | Enum-like constants (`as const` objects + derived types) | `FilterFieldOperator`, `SortDirection`, `Parameter`, `URLParameter` |

## File Organization

- Exported **types** (interfaces, type aliases) live in a `types.ts` next to the implementation; constants in `constants.ts`; main implementation in `module.ts`.
- Barrel `index.ts` files re-export from `types.ts`, `constants.ts`, and `module.ts`; the package's public API is whatever `src/index.ts` re-exports.
- Per-parameter code is split into `{fields,filters,pagination,relations,sorts}/` directories — keep new parameter logic in the matching directory across all packages.

## Git Hooks

Husky runs a single hook:

- **commitlint** (`commit-msg` hook) — validates Conventional Commits format via `@tada5hi/commitlint-config` (`commitlint.config.mjs`)

## Commit Convention

Commits follow **Conventional Commits** (angular preset):

```
feat(core): add elemMatch filter operator
fix: make query properties readonly
chore: update release-please configuration
```

No AI-attribution trailers in commits, issues, or PRs (see AGENTS.md).

## TypeScript

- `tsconfig.base.json` holds shared options from `@tada5hi/tsconfig`. Root and package `tsconfig.json` files serve the IDE and ESLint, with `@rapiq/*` source mappings. Package IDE configs inherit the workspace file set so Find Usages reaches other packages. `tsconfig.build.json` (src), `tsconfig.test.json` (src + test), and core's public declaration check extend the base directly, preserving package-export resolution through `dist/`.
- Heavy use of recursive conditional types for typed key paths (`NestedKeys<T>`, depth-limited to avoid infinite recursion) — be careful when touching `packages/core/src/types.ts`; small changes can explode type-check time.
- TypeScript 6 at the root.

## Build Output

- Each package builds to `dist/`: `index.mjs` (ESM) + `index.d.mts` (types) — ESM-only, wired via the `exports` map (`import` + `types` conditions) in each `package.json`.
- Per package, `build` = `build:types` (`tsc --noEmit`) then `build:js` (`tsdown`). `npm run build` (root) = `npx nx run-many -t build`; `prepublishOnly` rebuilds per package.

## Release Process

- **release-please** (`release-please-config.json`, manifest-driven) manages the query-pipeline packages (core, parsers, codec, backend adapters) as one linked version group. The experimental `@rapiq/adapter-kit`, `@rapiq/cache` and `@rapiq/cache-redis` sit outside that group on independent `0.x` lines: breaking changes bump their minor (`bump-minor-pre-major`), and features bump their patch (`bump-patch-for-minor-pre-major`). Releases use component-qualified tags, and the node-workspace plugin updates internal peer dependency ranges.
- `packages/adapter-kit` has a one-time `release-as: 0.1.0` override to start its independent version line. Remove the override immediately after that release PR is merged so subsequent releases advance from `0.1.0`.
- Every public package publishes with npm access `public` and dist-tag `beta`; a prerelease must never update npm's `latest` tag.
- The private `@rapiq/docs` workspace keeps its internal `@rapiq/*` build inputs in `devDependencies` with `*` ranges. This ensures clean installs always link the current workspaces across major/prerelease bumps without adding docs tooling to the production audit.
- Release workflow: `.github/workflows/release.yml` runs on `master`. After release-please creates releases it installs, builds, lints, runs coverage, uploads coverage, and only then publishes. General CI runs on `develop`, `master`, `next`, `beta`, `alpha`.
- Do not bump versions or edit `CHANGELOG.md` manually.

## References

External project references live in `.agents/references/` — one Markdown file per external project (e.g. `.agents/references/typeorm.md`). When looking up source code in a referenced project (TypeORM, qs, pathtrace, smob), update the corresponding reference file with:

- The source file path / function name in the external project
- The corresponding file path / function name in this project
- Any behavioral differences between the implementations

This builds a cumulative mapping over time so future work can quickly find corresponding code without re-searching.

## Documentation Site

| Change | Docs to update |
|--------|----------------|
| Parameter syntax/semantics (fields, filters, sorts, …) | `packages/docs/guide/` API reference pages |
| New package or export | `packages/docs/guide/` + root `README.md` |
