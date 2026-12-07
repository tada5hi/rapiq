# Relations

Load related resources alongside the primary one, and unlock their fields for [selection](/guide/fields), [filtering](/guide/filters) and [sorting](/guide/sort).

| | |
|---|---|
| URL key | `include` |
| AST nodes | `Relations` / `Relation { name }` |
| Schema options | `allowed`, `default`, `mapping`, `validate` / `validateMany` |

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

Nested paths automatically include their parents: requesting `items.realm` includes `items` too, even when a `mapping` alias expands to the path.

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
| `default` | Relations included when the client sends no include. See [Default includes](#default-includes). |
| `mapping` | Alias → relation translation applied before validation. |
| `validate` / `validateMany` | Per-request [key hooks](/guide/schemas#validate-hooks-parse-context): may this actor traverse this relation? See below. |

### Default includes

`default` lists the relations a read includes when the client sends no `include` (absent, `include=` or an empty list):

```typescript
defineSchema<User>({
    relations: {
        allowed: ['items'],
        default: ['realm'],
    },
});
```

- Any include from the client replaces the default, even one naming another relation (`include=items` reads `items` only).
- Entries are **root relation names** of the schema: a dotted path (`realm.owner`), a `mapping` alias or a name outside the relation name grammar is refused with a `SchemaError` when the schema is defined.
- Like `fields.default`, a default entry counts as allowed: the client may also include it explicitly. Being allowed, it also extends the relation allow-list that filters and sorts traversal falls back to (`filters.relations` and `sorts.relations` default to `relations.allowed`). Declaring `default` on a schema without `allowed` makes the default the allow-list: every other relation is then refused for includes, filters and sorts alike.
- Defaults are server-authored and bypass the relations `validate` / `validateMany` hooks, the same as the filters and sorts defaults. (The fields hook, by contrast, judges the fields a default expands into the projection, see [#1017](https://github.com/tada5hi/rapiq/issues/1017).) Otherwise a default include acts like an explicit one: it gates fields input addressing a relation, and the related schema's field defaults are projected.
- The bypass covers the include only. A client filter traversing the same relation still records its traversal for the hooks, so when the hook refuses that relation, the relation is pruned from the query, the default include with it.
- A client cannot ask for "no includes" while a default exists: a blank `include` reads as absent and gets the default.
- Only the root schema of a parse applies its default; a related schema's `default` does not chain.
- A grouped read hydrates no relation, so it drops a default include no filter traverses, without an error under `throwOnFailure`.
- Schema-aware encoding of a query without includes never writes the default onto the wire; the receiving parse applies it. Re-encoding a decoded query writes the default explicitly, since the decoded query carries it as an ordinary include.
- [`describe()`](/guide/schemas) lists it in `relations.default` and folds it into `relations.allowed`.

## Key-value relations (removed) {#key-value-relations}

Earlier 2.x releases declared an open key set as a relation (`relations: { keyValue: ['attributes'] }`) and read it whole through `include=attributes`. That declaration is gone: a leftover `keyValue` option (from a variable, a spread or plain JS) is refused when the schema is defined, with a `SchemaError` (`KEY_UNKNOWN`) naming the migration, as is any other option the relations schema does not know. An open key set is now a [wildcard entry](/guide/schemas#wildcards) of the allow-lists, and where its keys are stored is the adapter's business: a [key resolver](/guide/key-resolvers) serves keys stored as `(name, value)` rows. A wildcard prefix is no relation, so an include of it (`include=attributes`, `include=user.attributes`) is refused like any relation the schema does not permit (`keyNotAllowed`, or `keyPathNotAllowed` for a path through it; dropped, or thrown under [`throwOnFailure`](/guide/schemas#failure-behavior-drop-vs-throw)). `fields=attributes` reads the whole map.

| Before | Now |
|---|---|
| `relations: { allowed: ['attributes'], keyValue: ['attributes'] }` | `fields: { allowed: [..., 'attributes.*'] }`, and `filters: { allowed: [..., 'attributes.*'] }` to filter on the keys |
| the side table served under the relation | a key resolver with `prefix: 'attributes'`, e.g. `keyTableResolver({ ..., prefix: 'attributes' })` |
| `include=attributes` | `fields=+attributes`: the default projection plus a [whole-prefix read](/guide/fields#wildcards); `fields=attributes` reads the map alone |
| `include=attributes&fields[attributes]=-salary` | `fields=+attributes,-attributes.salary`. An exclusion subtracts only from a whole-prefix read, so a bare `fields[attributes]=-salary` subtracts nothing and reads no map |
| `fields[attributes]=department,app.theme`, `filter[attributes.department]=sales` | the same spelling: keys below the wildcard prefix. The keys are fields of the record now, so a fieldset naming only them replaces its default projection; keep it with `+` (`fields=+attributes.department`) |
| the fields hook gating a whole-map read after the load (`Relation.keyValueGate`) | the hook judges `attributes.*` once at parse time; a condition verdict becomes the read's name suffix condition, which hides the failing keys after the fetch |

A wildcard applies wherever its schema does, also below a relation (`fields[user]=attributes.department` on a `user_role` root), which a key-value relation refused.

### Gating keys {#gating-keys}

The relation policy no longer applies to these keys: a key below a wildcard prefix, and a whole-prefix read, record no relation traversal for the prefix, so `relations.allowed`, `relations.validate` and `relations.validateMany` never see it (only a relation the key is reached through is checked, `user` for `user.attributes.department`). Move such checks into the hooks that do:

- the fields hook (`fields.validate` / `validateMany`) judges a named key under its full name (`attributes.salary`) and a whole-prefix read once under `attributes.*`;
- the filters hook judges a filter leaf with `field: 'attributes.salary'`.

Answer the two names of the fields hook consistently: see [fields](/guide/fields#wildcards).

### Read shape {#read-shape}

A record without rows reads `attributes: {}` for a read below the prefix, whole or by named keys; a requested key without a row is absent from the map, while a flat served name (`keys: ['locale']`) without a row reads `null`. What a read loads is the same on every adapter: see [What a record read loads](/guide/key-resolvers#what-a-record-read-loads).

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

- **Traversal counts.** The hook also gates relations reached through dotted [filter](/guide/filters), [field](/guide/fields) and [sort](/guide/sort) keys (`filter[items.id]`, `fields[items]`, `sort=items.name`), which the backends would otherwise auto-join. It runs **once per distinct relation** across the whole query, so a join has a single authorization point regardless of which parameter forced it. A key naming a relation whole counts only when the schema declares the relation (`relations.allowed`, `relations.default` or `schemaMapping`), or when an array operator (`size`, `elemMatch`, `all`) targets it: a comparison, sort or field on a column named like a registered schema (`filter[scope]=oauth2` next to a `scope` schema) never reaches the hook.
- **Rejection prunes deep.** Rejecting a relation drops every deeper relation reached through it and every dependent key in every parameter, at parse time; the pruned branch never enters the AST. Under [`throwOnFailure`](/guide/schemas#failure-behavior-drop-vs-throw) the rejection fails the parse instead, recorded as a `KEY_VALIDATE_REJECTED` issue for the `relations` parameter on the [trace](/guide/errors#issue-traces) of the raised `inputRejected` error.

One thing pruning never drops: a [`preserve()`](/guide/merging-queries#preservation-is-for-relation-pruning) filter condition. If a filters [`validate` hook](/guide/filters#schema-options) preserves a condition that names a relation this hook rejects, the two hooks contradict each other: pruning the condition returns a result set the policy did not describe (a *wider* one for the usual `and(<leaf>, <scope>)` residual), keeping it joins a relation the gate refused. Parsing therefore throws a `SchemaError` with `ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED` rather than picking one. That is a server misconfiguration, not client input: see [Authorization](/guide/recipes/authorization#scoping-server-conditions). The exception is a residual the filters hook of a *related* schema attached to a client leaf through this relation (`filter[realm.name]`, judged by the realm schema's hook): the client chose that traversal, so the request fails as client input instead: the leaf is refused with `KEY_PATH_NOT_ALLOWED`, or, under a throwing policy, the relation rejection itself is raised.

A schema `default` filter is exempt from pruning: it is the server-authored baseline and is re-applied after the gate has run, even when it names a rejected relation. Preserving a default opts it back into the contradiction check, since it asserts the same must-survive contract as a residual and raises the same error.

## Interaction with other parameters

Parsed relations feed back into the other parameter parsers: fields input that addresses a relation (`items.id`, `realm.name`) is only accepted when the relation was requested and allowed, so request the relation first. Filters and sorts input is gated by the schema's `filters.relations` / `sorts.relations` (defaulting to `relations.allowed`) and does not need the include. A [validate hook](#validate-hooks) participates in the same wiring: it also authorizes the relations those keys traverse.

## On violation

Disallowed or invalid relation input is dropped silently; with [`throwOnFailure`](/guide/schemas#failure-behavior-drop-vs-throw) it fails the parse instead (`RelationsParseError` from `parseRelations`, the general `ParseError` from a whole-query parse, each carrying the rejection on its [issue trace](/guide/errors#issue-traces)).
