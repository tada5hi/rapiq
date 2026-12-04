# @rapiq/conformance

A private, unpublished test package: a property-based suite (fast-check) that checks the three
query parsers against the documented schema policy.

## What it guarantees

For random schema setups and random, often sneaky requests:

- **filters**: no dialect returns a filter key or array target the policy refuses.
- **fields**: no dialect projects a field the policy refuses, and no emitted projection level
  (the root, an included relation) comes back empty when that would read as "every column".
- **agreement**: the simple, expression and mongo dialects parse the same condition alike, and
  `parse` agrees with `parseAsync`, up to the dialect differences the docs state.

Every parse runs in the simple, expression and mongo dialect, through `parse` and `parseAsync`.
A parse may succeed or be refused with a parse error; any other throw fails the property.
Each property also checks that at least one run parsed a non-empty output, so it cannot pass
vacuously.

Sorts and relations are intentionally not covered by properties; the fixes the suite found for
them are pinned by regression specs in the parser packages.

## How it works

Each run of a property takes four steps:

1. **Random schema.** `model/arbitrary.ts` draws a graph of 2 to 4 schemas: columns, relations,
   key-value relations, allow-lists, defaults, strict mode, mapping aliases (also chained, and a
   relation name aliasing another relation) and validate hooks that deny some names.
2. **Random request.** `requests/` draws a filter tree or a fields input over that graph. Names
   come from permitted and refused paths alike: unknown and reserved names, aliases, dotted
   relation paths, key-value keys, `$this`, nested `elemMatch`.
3. **Parse.** The request is rendered in each dialect's spelling and parsed with a registry
   built from the graph, through `parse` and `parseAsync`, under a drawn failure policy.
4. **Check.** Every key of the parsed query is judged by the oracle: a small restatement of the
   documented rules (`packages/docs/guide/`) that reads the plain graph and never the resolver.

One example: the root schema's filters hook blocks `realm.secret`, and the client sends
`elemMatch(realm, eq(secret, 'x'))`. The hook must see the interior leaf under its full path, so
every dialect has to drop the condition. If one returns it, the oracle refuses `secret` inside
`realm` and fast-check shrinks the case and prints a replayable seed. The first test of
`unit/properties/filters.spec.ts` is exactly this case.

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

## Running

```sh
npx nx run @rapiq/conformance:test
```

The default is 200 runs per property. For a longer run, raise the count and lift the timeout:

```sh
RAPIQ_PROPERTY_RUNS=5000 npm run test --workspace=packages/conformance -- --testTimeout=0
```

The normal CI runs the default. A nightly workflow (`.github/workflows/conformance.yml`, also
startable by hand) runs every property with `RAPIQ_PROPERTY_RUNS=5000`.

A failure prints the shrunk counterexample with its `seed` and `path`; replay it with
`RAPIQ_PROPERTY_SEED=<seed> RAPIQ_PROPERTY_PATH=<path>`.

## Extending

- **A schema feature**: add it to `SchemaModel` (`model/types.ts`), declare it in
  `buildRegistry` (`model/registry.ts`) and draw it in `model/arbitrary.ts`.
- **A rule**: add it to the oracle file of its parameter, citing the docs section it restates,
  and add one case per direction to the matching `unit/oracle/` table.
- **A counterexample**: fix the parser, then pin the shrunk case as a regression spec in the
  package that owns the fix.

## Not covered yet

- Adapter-level checks (invariant 6 of #1032): what a parsed query does in SQL, TypeORM, Prisma,
  Drizzle or memory.
- Sorts and relations, see above.
