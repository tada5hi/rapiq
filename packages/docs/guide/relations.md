# Relations

Load related resources alongside the primary one, and unlock their fields for [selection](/guide/fields), [filtering](/guide/filters) and [sorting](/guide/sort).

| | |
|---|---|
| URL key | `include` |
| AST nodes | `Relations` / `Relation { name }` |
| Schema options | `allowed`, `mapping`, `validate` / `validateMany` |

## On the wire

```txt
include=realm,items           comma-separated
include=items.realm           nested path (dot notation)
```

Parser input shapes:

```typescript
{ relations: 'realm,items' }        // comma-separated string
{ relations: ['realm', 'items'] }   // array
{ relations: ['items.realm'] }      // nested paths
```

Nested paths automatically include their parents: requesting `items.realm` also includes `items`.

## Building in code

```typescript
defineQuery<User>({ relations: ['items.realm'] });

// record form works too
defineQuery<User>({ relations: { realm: true, items: { user: true } } });

defineRelations<User>(['realm']);   // standalone fragment
```

## Validation

Each requested relation is checked against the schema's `allowed` list. Nested paths resolve segment by segment through [`schemaMapping`](/guide/schemas#the-registry-relations): for `items.realm`, the `items` segment must be allowed on the root schema and `realm` on the schema registered for `items`.

Relation names must match `[a-zA-Z0-9_-]` segments separated by dots; anything else is dropped (or throws with `throwOnFailure`).

## Schema options

```typescript
defineSchema<User>({
    relations: {
        allowed: ['realm', 'items'],
        mapping: { children: 'items' },
    },
    schemaMapping: {
        items: 'item',
        realm: 'realm',
    },
});
```

| Option | Description |
|---|---|
| `allowed` | Traversable relation names. Omit to allow all; `[]` blocks the parameter. |
| `mapping` | Alias → relation translation applied before validation. |
| `validate` / `validateMany` | Per-request [key hooks](/guide/schemas#validate-hooks-parse-context): may this actor traverse this relation? See below. |

## Keyed relations

Operator-defined data (custom attributes stored as `(name, value)` rows, say) is exposed as one map under a relation, `attributes: { department: 'sales', beta: true }`. Its names are created at runtime, so the schema cannot list them. Declare the relation as keyed on the **root** schema of the query:

```typescript
defineSchema<User>({
    name: 'user',
    relations: {
        allowed: ['attributes'],
        keyed: ['attributes'],
    },
});
```

A keyed relation is still a relation: it must be permitted like any other (`allowed`, or a filters `relations` list) and passes the relation hooks. It needs no registered schema. A relation a schema declares keyed is keyed only where that schema is the root of the query; reached from another root (`include=user.attributes` on a `user_role` query) it is refused for every parameter, even when a registered schema is mapped to it. [`describe()`](/guide/schemas) lists it in `relations.keyed` and not in `relations.schemas`.

The key is **everything after `attributes.`, dots included**: `attributes.app.theme` names the key `app.theme`. A key segment named `__proto__`, `constructor` or `prototype` is refused, in all three dialects.

| Request | Result |
|---|---|
| `include=attributes` | the whole map; the relation gate applies |
| `fields[attributes]=department,app.theme` | only those keys; it implies the include (the relation gate still applies) |
| `fields[attributes]=-salary` | an exclusion-only fieldset: the whole map minus `salary` |
| `filter[attributes.department]=sales&filter[attributes.location]=berlin` | one condition per key, each matched on its own row, so the two keys may sit on two different rows |
| `sort=attributes.x` | refused with `keyNotAllowed` (silently dropped in a non-strict parse) |
| `include=attributes.x` | read as `include=attributes`: the path below the keyed relation is refused (`keyPathNotAllowed`, dropped in a non-strict parse) and its parent include is kept |
| `sort=attributes` | refused with `keyNotAllowed`: a map has no order |
| `include=user.attributes` (from another root) | refused with `keyPathNotAllowed`, for every parameter: only relations of the root schema are keyed |

Only equality-style operators are served by the backends that read the map from a key-value table; see [@rapiq/adapter-typeorm](/packages/adapter-typeorm#keyed-relations) and [@rapiq/adapter-sql](/packages/adapter-sql#keyed-relations).

### Gating keys

Concrete keys reach the **parent** schema's hooks as `attributes.<key>`: the `fields.validateMany` / `fields.validate` hooks receive the key, and the filters `validate` hook receives a leaf with `field: 'attributes.<key>'`. A key the hook rejects never enters the AST. Nobody requested the names of a whole-map read (`include=attributes`), so the parse-time hooks cannot see them; they are gated when the map is loaded. That gate is [@rapiq/adapter-typeorm](/packages/adapter-typeorm#keyed-relations)'s: the `validate` option of `hydrate` receives query keys (`attributes.<key>`). [@rapiq/adapter-sql](/packages/adapter-sql#keyed-relations) has none, so a caller running its loads filters the rows itself before `merge`. Reuse the same function for both hooks:

```typescript
const { hydrate } = adapter.execute(query);
const entities = await queryBuilder.getMany();

await hydrate(entities, { validate: (keys) => gate(keys, ctx, scope) });
```

`validate` may return the kept keys or a verdict record like `fields.validateMany`; only `true` keeps a key, a condition verdict drops it.

### Read shape

A parent without rows reads `attributes: {}`. A requested key without a row is absent from the map, unlike a flat [key-value field](/guide/fields#key-value-table-fields), which mounts `null`.

## Validate hooks

Allow-lists are static; `validate` / `validateMany` decide **per request**. Every parse/decode call may carry a context (typically the authenticated actor), and the hook answers for each requested relation with that context in hand. The general contract (verdicts, the scope argument, batching, sync/async) lives at [Validate hooks and parse context](/guide/schemas#validate-hooks-parse-context).

```typescript
type Actor = { permissions: string[] };

defineSchema<User, Actor>({
    name: 'user',
    relations: {
        allowed: ['realm', 'items'],
        // may THIS actor include THIS relation? A missing context
        // must be rejected explicitly: it does not fail closed on
        // its own.
        validate: (relation, actor) => !!actor && actor.permissions.includes(`${relation}_read`),
    },
    schemaMapping: { items: 'item' },
});

const query = parser.parse(input, { schema: 'user', context: actor });
```

The hook runs on the canonical (alias-mapped) relation name against the schema that governs it: `include=items.realm` invokes the *user* schema's hook with `items` and the *item* schema's hook with `realm`. A relation is not a column, so an `ICondition` verdict has nothing to gate and counts as a rejection.

Two rules make the gate hard to bypass:

- **Traversal counts.** The hook also gates relations reached through dotted [filter](/guide/filters), [field](/guide/fields) and [sort](/guide/sort) keys (`filter[items.id]`, `fields[items]`, `sort=items.name`), which the backends would otherwise auto-join. It runs **once per distinct relation** across the whole query, so a join has a single authorization point regardless of which parameter forced it.
- **Rejection prunes deep.** Rejecting a relation drops every deeper relation reached through it and every dependent key in every parameter, at parse time; the pruned branch never enters the AST. Under [`throwOnFailure`](/guide/schemas#failure-behavior-drop-vs-throw) the rejection fails the parse instead, recorded as a `KEY_VALIDATE_REJECTED` issue for the `relations` parameter on the [trace](/guide/errors#issue-traces) of the raised `inputRejected` error.

One thing pruning never drops: a [`preserve()`](/guide/merging-queries#preservation-is-for-relation-pruning) filter condition. If a filters [`validate` hook](/guide/filters#schema-options) preserves a condition that names a relation this hook rejects, the two hooks contradict each other: pruning the condition returns a result set the policy did not describe (a *wider* one for the usual `and(<leaf>, <scope>)` residual), keeping it joins a relation the gate refused. Parsing therefore throws a `SchemaError` with `ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED` rather than picking one. That is a server misconfiguration, not client input: see [Authorization](/guide/recipes/authorization#scoping-server-conditions).

A schema `default` filter is exempt from pruning: it is the server-authored baseline and is re-applied after the gate has run, even when it names a rejected relation. Preserving a default opts it back into the contradiction check, since it asserts the same must-survive contract as a residual and raises the same error.

## Interaction with other parameters

Parsed relations feed back into the other parameter parsers: fields input that addresses a relation (`items.id`, `realm.name`) is only accepted when the relation was requested and allowed, so request the relation first. Filters and sorts input is gated by the schema's `filters.relations` / `sorts.relations` (defaulting to `relations.allowed`) and does not need the include. A [validate hook](#validate-hooks) participates in the same wiring: it also authorizes the relations those keys traverse.

## On violation

Disallowed or invalid relation input is dropped silently; with [`throwOnFailure`](/guide/schemas#failure-behavior-drop-vs-throw) it fails the parse instead (`RelationsParseError` from `parseRelations`, the general `ParseError` from a whole-query parse, each carrying the rejection on its [issue trace](/guide/errors#issue-traces)).
