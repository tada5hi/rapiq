<p align="center">
  <a href="https://github.com/tada5hi/rapiq">
    <img src="https://raw.githubusercontent.com/tada5hi/rapiq/master/.github/assets/logo.svg" alt="rapiq" width="100" height="100">
  </a>
</p>

<h1 align="center">@rapiq/conformance</h1>

<p align="center">
  <b>Random schemas and requests, parsed in every rapiq dialect, checked against an independent policy oracle.</b><br>
  A property-based suite for the schema policy of the three query parsers.<br>
  Private and test-only: it is never published to npm.
</p>

<p align="center">
  <a href="https://github.com/tada5hi/rapiq/blob/master/LICENSE"><img src="https://img.shields.io/github/license/tada5hi/rapiq?color=blue" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://github.com/tada5hi/rapiq">Monorepo</a>
  ·
  <a href="https://rapiq.dev/guide/schemas">Schemas guide</a>
  ·
  <a href="https://rapiq.dev/guide/filters">Filters guide</a>
  ·
  <a href="https://rapiq.dev/guide/fields">Fields guide</a>
  ·
  <a href="#properties">Properties</a>
  ·
  <a href="#running">Running</a>
</p>

---

Part of [**rapiq**](https://github.com/tada5hi/rapiq). Typed REST queries: *build, transport, validate, execute.*
`@rapiq/conformance` checks that `@rapiq/parser-simple`, `@rapiq/parser-expression` and `@rapiq/parser-mongo` enforce what the schema guide promises (allow-lists, wildcard entries, strict mode, mapping aliases, relation gates, validate hooks, reserved names) for requests nobody wrote down by hand.

## Why @rapiq/conformance?

A schema is a security boundary: the parsed query is what reaches the database. A hand-written spec checks the combinations its author imagined: one schema, one hook, one spelling of the request. The bypasses sit in the combinations nobody imagined: a hook on a related schema meeting an `elemMatch` interior, an alias that names a relation, a fields group that resolves no name, a `-` that empties a projection level.

For example: the root schema's filters hook denies `realm.secret`, and the client sends `elemMatch(realm, eq(secret,'x'))`. Inside the interior the leaf is written as `secret`, so a hook that only sees the written name lets it through. The hook must judge the leaf under its full path, and every dialect that can spell the condition has to drop it. That case is the first test of `test/unit/properties/filters.spec.ts`.

| Concern | Hand-written specs | @rapiq/conformance |
|---|---|---|
| **Coverage** | The combinations the author thought of, usually one schema at a time | 2 to 4 random schemas per run with allow-lists, wildcard entries, defaults, strict mode, chained aliases, relation gates and deny-hooks, under random requests |
| **Requests** | Well-formed input, spelled one way | Permitted and refused names alike: unknown and reserved names, aliases, dotted relation paths, keys below a wildcard prefix, `$this`, nested `elemMatch`, every fields wire form |
| **Dialects and modes** | One parser, usually `parse` only | The same request in the simple, expression and mongo dialects, through `parse` and `parseAsync` |
| **Expected result** | The author's reading of the rules, often taken from the current output | An oracle that restates the documented rules over plain data and never calls the resolver |
| **A failure** | A red test with the input it was given | A shrunk, minimal counterexample with the `seed` and `path` to replay it |

On the branch that introduced it, the suite found these bypasses, each fixed in `@rapiq/core` or `@rapiq/parser-simple` and pinned by a regression spec there:

- **Filters hook dispatch.** The filters `validate` hook ran only on the root schema: `filter[realm.secret]` bypassed a `realm` hook rejecting `secret`, and `elemMatch(realm, eq(secret,'x'))` bypassed both that hook and a root hook guarding `realm.secret`. Each leaf is now judged by the hook of the schema that owns it, and by the root hook under its full path.
- **`elemMatch($this)` pruning.** A leaf below `elemMatch($this, ...)` carried a `$this` segment in its path, so under the dropping policy `elemMatch(parent, elemMatch($this, eq(owner.id, ...)))` kept a filter through `parent.owner` after the relations hook had rejected that relation.
- **Owner residual under a rejected relation.** A related schema's hook returning `and(filter, preserve(residual))` under a relation the relations hook rejected raised a `SchemaError` (a server error) from client input. The client leaf is now refused with `KEY_PATH_NOT_ALLOWED`, and the rejected relation is reported once.
- **Field-group gating.** A fields group naming a relation that resolved no name of its own (`fields[items]=unknown`) projected the related schema's allowed names and auto-joined the relation without the relations hook ever running.
- **Self-emptied fields level.** A level the client emptied by itself (`fields=id,-id`) reached the backends as an empty fieldset, which reads as every column, the names a fields hook denies included. Such a level at the root or an included relation is now refilled with the projection it would have without client input (the default, or the allow-list expansion) minus the excluded names, or refused with `KEY_VALIDATE_REJECTED` under either failure policy when nothing is left.
- **Prefix-key loss in simple filters.** A filter field that was also the prefix of another key (`filter[name]=a&filter[name.x]=b`) was swallowed by the dotted key.
- **Reserved names.** The expression and mongo dialects accepted `__proto__`, `constructor` and `prototype` as keys on an open schema, where the simple dialect threw a generic input error; a mapping alias of such a name (`constructor` for `name`) was resolved like any other. All three dialects now refuse a reserved key as invalid under the failure policy, before its alias resolves.
- **Alias head-only mapping.** A schema's mapping alias rewrote segments below an aliased head too (`owner.alias`), which belong to the related schema.
- **Aliased include parents.** An include named through an alias (`abc` for `items.realm`) did not include its parent `items`.

<p align="center">
  <img src="../../.github/assets/conformance-loop.svg" alt="Each run draws a random schema graph and a random filters or fields request over it, renders the request in the simple, expression and mongo dialects and parses it through parse and parseAsync. An independent oracle judges every key that survives in the parsed query. A refused key fails the property: fast-check shrinks the case to a minimal counterexample and prints the seed and path to replay it." width="100%" />
</p>

## How it works

Each run of a property takes four steps:

1. **Random schema graph.** `model/arbitrary.ts` draws 2 to 4 schemas (`s0` is the root) from fixed name pools: columns, relations, `allowed` and `default` lists (a fields or filters allow-list may hold the wildcard entry `attributes.*`), `filters.relations`, `filters.arrays`, strict mode, mapping aliases (also chained, and a relation name aliasing another relation) and `validate` hooks (single or `validateMany`) that deny some names, keys below the wildcard prefix and whole-prefix reads among them. `model/registry.ts` turns the plain graph into a `SchemaRegistry`.
2. **Random request.** `requests/` draws a filter tree or a fields input over that graph. Names come from permitted and refused paths alike (keys below the wildcard prefix in and outside the free-form key grammar, also below a relation), biased towards permitted ones so passing runs parse real conditions. A fields input takes every wire form: a comma string, an array, a record keyed by relation, a `[root, record]` tuple and a nested record, with `+` and `-` modifiers and optional includes.
3. **Render and parse.** `support/dialects/` renders the request in each dialect's own spelling and builds the parser over the registry. `support/outcome.ts` parses it through `parse` and `parseAsync` (the filters and fields properties draw `throwOnFailure` per run, the agreement property always throws) and classifies each result: a parsed `Query`, or the sorted issue codes of a parse error. Any other throw is a defect and fails the test.
4. **Check.** The oracle judges every key of the parsed query. A refused key fails the property; fast-check shrinks the case and prints a replayable seed and path.

**The oracle is independent.** `oracle/` is a small restatement of the documented rules in `packages/docs/guide/` (schemas, filters, fields, relations), each rule citing the section it restates. It reads only the plain graph model and never calls `ResolutionScope` or a parser, so a bug in the resolver cannot make the oracle agree with it. Its rules have their own table-driven specs in `unit/oracle/`, one case per rule and direction.

**A property cannot pass vacuously.** `support/liveness.ts` fails a property when none of its parsed outputs was non-empty, so a generator that only produces refused requests turns red instead of green.

**Dialect differences are declared, not ignored.** Each dialect lists the documented differences the agreement property tolerates: expression stops at the first key violation, simple records one issue per rejected relation and orders its root conjuncts its own way, mongo negates by De Morgan operator flipping and cannot negate `$size` or `$elemMatch`. A request a dialect cannot spell (the simple dialect has no compound or array operator) is skipped for that dialect, and the expression dialect refuses a key outside the free-form grammar as `syntaxInvalid`, which the agreement property does not compare.

## Layout

```
test/
├── support/
│   ├── config.ts       # run settings (runs, replay seed and path)
│   ├── outcome.ts      # parse both ways and classify: query, parse error, or defect
│   ├── liveness.ts     # fails a property whose every output was empty
│   ├── collect.ts      # the filter paths of a parsed tree, with their elemMatch targets
│   └── dialects/       # per dialect: parser factory, filters renderer, documented differences
├── model/              # graph types, registry builder, the graph arbitrary, fixed fixtures
├── oracle/             # core.ts (shared rules), filters.ts, fields.ts
├── requests/           # filters.ts (condition trees), fields.ts (fields inputs and includes)
└── unit/
    ├── model/          # the generator reaches the mapping paths
    ├── oracle/         # one case per documented rule and direction
    └── properties/     # filters, fields, agreement
```

## Properties

Every property runs in the simple, expression and mongo dialect, through `parse` and `parseAsync`. Each spec opens with a worked example on the fixed graph of `model/fixtures.ts` (`s0` relates to `s1` and `s2`), which fails on every run if its bypass returns.

| Property | Invariant | Worked example |
|---|---|---|
| **filters** (`properties/filters.spec.ts`) | No dialect returns a filter key or array target the oracle refuses. | The root hook denies `realm.secret`; `elemMatch(realm, eq(secret,'x'))` parses to an empty filter tree in the expression and mongo dialects (the simple dialect has no spelling for it). |
| **fields** (`properties/fields.spec.ts`) | No dialect projects a field the oracle refuses, and no emitted level (the root, an included relation) comes back empty when that would read as every column. | `s2` allows only `secret` and its hook denies it; `fields[items]=secret` with the include `items` is refused with `KEY_VALIDATE_REJECTED` in every dialect. |
| **agreement** (`properties/agreement.spec.ts`) | Every dialect that can spell a condition parses it like the others, and `parse` like `parseAsync`, up to the documented dialect differences. | `s0` allows only `name` as a filter; `eq(secret,'x')` is refused with `KEY_NOT_ALLOWED` alike in every dialect. |

## Running

```sh
npx nx run @rapiq/conformance:test
# or
npm run test --workspace=packages/conformance
```

The package has no build output: its `build` only type-checks the test sources.

| Variable | Default | Effect |
|---|---|---|
| `RAPIQ_PROPERTY_RUNS` | `200` | Runs per property. |
| `RAPIQ_PROPERTY_SEED` | random | The seed of a run to replay. |
| `RAPIQ_PROPERTY_PATH` | none | The shrink path of a counterexample to replay. |

For a longer run, raise the count and lift the 5 s default test timeout:

```sh
RAPIQ_PROPERTY_RUNS=5000 npm run test --workspace=packages/conformance -- --testTimeout=0
```

The normal CI runs the default. The nightly workflow [`.github/workflows/conformance.yml`](../../.github/workflows/conformance.yml) (scheduled, and startable by hand through `workflow_dispatch`) runs every property with `RAPIQ_PROPERTY_RUNS=5000`.

A failure prints the shrunk counterexample with its `seed` and `path`. Replay exactly that case in the property that failed: the variables apply to every property, and the others draw different cases, so select its spec file and its test name:

```sh
RAPIQ_PROPERTY_SEED=<seed> RAPIQ_PROPERTY_PATH=<path> npm run test --workspace=packages/conformance -- \
    properties/fields.spec.ts -t "should never project a field the oracle refuses"
```

The other properties are `properties/filters.spec.ts` and `properties/agreement.spec.ts`; the failure report names the file and the test. A replayed case that parses to nothing in every dialect also trips the liveness check of its spec, which expects at least one non-empty output.

## Extending

- **A schema feature**: add it to `SchemaModel` (`model/types.ts`), declare it in `buildRegistry` (`model/registry.ts`) and draw it in `model/arbitrary.ts`. Check in `unit/model/` that the generator actually reaches it.
- **A rule**: add it to the oracle file of its parameter (`oracle/core.ts` for rules the fields and filters keys share), citing the docs section it restates, and add one case per direction to the matching `unit/oracle/` table.
- **A counterexample**: fix the parser, then pin the shrunk case as a regression spec in the package that owns the fix. When the bypass is one the properties find only rarely, also make it the worked example of its property.

## Notes

- **Sorts and relations have no property.** The fixes the suite found for them are pinned by regression specs in the parser packages. Sorts wildcards are therefore not drawn; the three dialects share one fields and one sorts parser, so only filters can disagree on a wildcard key.
- **Adapter-level checks are not covered.** The suite judges the parsed `Query`, not what it does in SQL, TypeORM, Prisma, Drizzle or memory (invariant 6 of [#1032](https://github.com/tada5hi/rapiq/issues/1032)).
- **The properties discover, the regression specs guard.** A random property may need many runs to hit a known regression again: a reintroduced bypass took several hundred runs on average to surface (measured mean about 700, range 24 to 3,349 over 15 seeds), more than the default 200. The worked examples and the regression specs in the owning packages catch it on every run.
- **Generated hooks judge by name only.** They deny the fixed names of the graph's `deny` lists. Hooks that read the parse context or return a replacement condition are not generated; hand-written specs cover them, e.g. `packages/core/test/unit/parser/parameter/filters/validate-owner.spec.ts`.

## License

Published under the [MIT License](https://github.com/tada5hi/rapiq/blob/master/LICENSE).
