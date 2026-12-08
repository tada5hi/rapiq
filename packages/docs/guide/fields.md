# Fields

Select which resource fields are returned, or extend/shrink the server's default selection.

| | |
|---|---|
| URL key | `fields` |
| AST nodes | `Fields` / `Field { name, operator?, condition? }` |
| Schema options | `allowed`, `default`, `required`, `mapping`, `validate` / `validateMany` |

## On the wire

```txt
fields=id,name,email          one list for the root resource
fields[items]=id,name         per-relation lists
fields[$root]=id,name         root list when combined with per-relation lists
fields=+email                 extend the default selection
fields=-name                  shrink it
```

A lone root list keeps the bare `fields=` form. As soon as root and relation fieldsets travel together, the [URL codec](/guide/wire) spells the root group with the reserved `$root` token (`fields[$root]=id,name&fields[items]=id`). Decoding also accepts a bare `fields=` next to `fields[...]=` groups, in either order: `fields=id,name&fields[items]=id` selects the same fields.

The equivalent parser input shapes (what [`SimpleParser`](/packages/parser-simple) and the [URL decoder](/guide/wire) accept):

```typescript
{ fields: 'id,name,email' }                    // comma-separated string
{ fields: ['id', 'name'] }                     // array of names
{ fields: { items: ['id', 'name'] } }          // record keyed by relation
{ fields: [['id'], { items: ['id'] }] }        // tuple: base + relations
```

## Include & exclude modifiers

A field name can carry a prefix that changes how it combines with the schema's `default` selection:

| Syntax | Meaning |
|---|---|
| `name` | Select this field (replaces the default selection). |
| `+name` | **Include**: extends the default selection instead of replacing it. |
| `-name` | **Exclude**: removes the field from the selection. |

```typescript
// schema default is ['id', 'name']
{ fields: '+email' }   // → id, name, email
{ fields: '-name' }    // → id
```

In the AST, the prefix becomes `Field.operator` (`FieldOperator.INCLUDE` / `FieldOperator.EXCLUDE`).

## Building in code

The same shapes work as typed [build input](/guide/building-queries); field paths are checked against the record type:

```typescript
defineQuery<User>({ fields: ['id', '+email'] });

defineFields<User>(['id', 'name']);   // standalone fragment
```

## Fields of related records

Fields of a relation use the relation name as key (or a `relation.field` path) and validate against the **related** schema, resolved through [`schemaMapping`](/guide/schemas#the-registry-relations). The relation must be permitted: listed in `relations.allowed` when the schema declares it (without that list only when the schema declares it in `schemaMapping`, and never when the schema is [strict](/guide/schemas#strict-mode)), and accepted by the relations [hooks](/guide/relations), which judge every relation a fields key traverses. When the request carries an [include](/guide/relations) parameter, even a blank one, or the schema's default includes stand in for an absent one, the relation must also be among the includes; a fieldset of a relation the request does not include is dropped. Without an include parameter and without default includes, a relation field auto-joins its relation, as a dotted filter or sort key does.

```typescript
{
    relations: ['items'],
    fields: { items: ['id', 'name'] },
}
```

A per-relation fieldset governs the projection of an included relation: the backends hydrate `items` with exactly the listed columns (`@rapiq/adapter-typeorm` additionally selects the relation's primary key, so the relation object hydrates reliably even when every listed column is NULL). When the related schema declares `fields.default` (or an `allowed` list), those apply to the include the same way. Only an include without any fieldset, against a schema without a `fields` block, hydrates the whole record.

A relation the schema declares (`relations.allowed`, `relations.default` or `schemaMapping`) named as a field (`fields=id,items`) reads like its group without names: it projects the related schema's `default` (or its `allowed` list), and the related schema's hooks judge those names, so `fields=id,items` and `fields[items]=` with `fields=id` select the same. The parent's allow-list must still admit the name, and a relation the request does not include is refused like any key below it; `-items` next to it takes the pick back. A relation listed in the parent's `default` or `allowed` list is left out of the input-less projection when its schema declares an `allowed` or `default` list, or when the request does not include it; [include](/guide/relations) it to hydrate it. A level such a list leaves without a key of its own fails the parse closed (`KEY_VALIDATE_REJECTED`), whatever `throwOnFailure` says: every backend would read it as every column. A relation whose schema declares neither an `allowed` nor a `default` list, or that has no registered schema, stays a pick of the whole relation: every adapter then hydrates it whole, as an include without a fieldset (`@rapiq/adapter-sql` when its `schema` option declares the relation). A fieldset naming relations only, built in code (`fields: ['items']`), narrows the root to its primary key on `@rapiq/adapter-typeorm`; `@rapiq/adapter-sql` knows no primary key and refuses it (`fields:relation-only`). A name the schema declares no relation for is a column, even when a registered schema carries the same name; declare every relation a client may name in a fieldset, since an undeclared one reaches the adapters as a bare name, which an adapter that knows the relation hydrates whole past the related schema's fields policy.

## Schema options

```typescript
defineSchema<User>({
    fields: {
        allowed: ['id', 'name', 'email', 'age'],
        default: ['id', 'name'],
        mapping: { displayName: 'name' },
    },
});
```

| Option | Description |
|---|---|
| `allowed` | Selectable field names. Omit to allow all; `[]` blocks the parameter. |
| `default` | Selection when the client sends nothing (or only `+`/`-` modifiers). |
| `required` | Columns every read fetches, whatever the client asked for. See [Required columns](#required-columns). |
| `mapping` | Alias → field translation applied before validation. |
| `validate` / `validateMany` | Per-request [key hooks](/guide/schemas#validate-hooks-parse-context): accept or reject a field per actor, or hide its value on some rows. |

The hooks judge every field the response will contain: the names a client sends, and the names the schema adds itself (a request without a `fields` parameter expands `default`, or without one `allowed`; `+`/`-` modifiers start from the same set). A check such as `validateMany: (keys, actor) => keys.filter((key) => key !== 'secret' || actor.canReadSecret)` therefore also holds for a plain `GET /users`. A name the schema added that a hook rejects is dropped silently, even under `throwOnFailure`, since the client never asked for it; a condition verdict hides its value on some rows, as for a requested field. Excluded (`-name`) fields are never judged.

An empty fieldset reads as *every column* to every backend, and an include without a fieldset hydrates the whole record. So when the hooks deny every field of the root or of an included relation, the parse fails closed with `KEY_VALIDATE_REJECTED` for the denied names, whatever `throwOnFailure` says, rather than widening the projection to the names it denied. The same holds when the client input empties the root or an included relation by itself (`fields=id,-id`, or a `-` on every name the level would project): the level falls back to its input-less projection (`default`, or the `allowed` expansion) minus the excluded names, which the hooks judge like any name the schema adds, and the parse fails closed with `KEY_VALIDATE_REJECTED` when the excludes leave nothing. A relation the query does not include projects nothing once the client excluded all of its names (`fields[items]=-id` without `include=items`), so that request succeeds unchanged. A schema without `default` and `allowed` has no projection to fall back to, so excluding its names still yields the empty (every column) fieldset. Keep at least one field the actor may read in `default` (or `allowed`).

## Required columns {#required-columns}

Some columns are needed on every read, whatever the client asked for: the columns a per-row authorization check reads, say. `required` names them, each one column of the record under its own name (never a dotted name, a wildcard, a relation or a `mapping` alias; `defineSchema()` throws a `SchemaError` with `ErrorCode.KEY_INVALID` otherwise).

```typescript
defineSchema<Client>({
    name: 'client',
    fields: {
        allowed: ['id', 'name', 'realmId'],
        default: ['id', 'name'],
        required: ['realmId', 'ownerId'],
    },
});
```

The parser adds the required columns a projection misses to every level it narrows: the root, or a relation the query includes, holding a field the client sees at or below it (a column, a key below a [wildcard](#wildcards) prefix, or a field of a deeper relation: `fields=realm.name` narrows the root too). `fields=name` reads `name`, `realmId` and `ownerId`. An exclusion (`fields=-realmId`) does not remove one. A level holding no field (no `fields` input and no `default` or `allowed` list, or an include without a fieldset) is read whole, the required columns included, so it is left alone. On `@rapiq/adapter-typeorm` with `relations.hydrationMode: 'key'`, such an include hydrates its primary key only, required columns not included: give it a field (`fields[realm]=id`) to fetch them.

The fields policy still decides what the client sees:

| The policy | The required column |
|---|---|
| admits it (the allow-list, and the hooks accept it) | is returned like any selected field, requested or not. |
| answers with a condition | hides its value on the rows failing it, like any [row-scoped field](#row-scoped-fields). |
| leaves it out of `allowed`, or a hook rejects it | is fetched as an internal field (`Field.internal`): no row returns it. |

A hook judges a required column the client did not ask for like a name the schema adds: a rejection never fails the parse, whatever `throwOnFailure` says. With the schema above, `ownerId` (outside `allowed`) is fetched as an internal field.

An internal column is selected like any field and removed by the post-fetch pass of the field conditions: `@rapiq/adapter-memory` applies it while projecting, and the `findMany()` / `findManyAndCount()` runners of the typeorm, prisma and drizzle adapters run that pass for you, so their result never holds it. A check that must read an internal column runs its own fetch, finished with the output's `complete()`:

```typescript
const output = adapter.execute(query);
const rows = await queryBuilder.getMany();

// the check: every selected column is on the rows, internal ones included
assertRealmAccess(rows);

await output.complete(rows);

res.json(rows);
```

`complete(rows)` is the step the runners take after their fetch, in place: it loads the keys of the [key resolvers](/guide/key-resolvers), applies the field conditions (an internal column goes), and removes what the read selected for the server alone: a column selected only because a [row-scoped field](#row-scoped-fields)'s condition reads it (`salary` for a condition on `name` that reads it), and on `@rapiq/adapter-typeorm` a `select: false` required column of a level read whole, which the adapter adds since the entity's whole selection leaves it out. The rows keep their identity, so an entity stays an instance of its class. The check sees no served key yet: a check on a served key reads the records once `complete` resolved (or a runner's result), where the keys are mounted; a field condition cannot read one (`fields:condition-key-resolver`). An internal field has no wire form: the URL encoders leave it out (the server adds it again on decode), and refuse with `FEATURE_UNSUPPORTED` (`fields:internal`) when its level would be left without a field the client sees, since the wire would then read that level whole. A [merge](/guide/merging-queries) refuses to let a field the other side hides survive visible (`FIELDS_CONDITION_DISCARDED`).

## Row-scoped fields

A `validate` / `validateMany` hook may answer with a condition instead of a boolean. The field stays selected, and the condition lands on the `Field` node as `Field.condition`: it **hides the field's value on the rows that do not satisfy it**.

```typescript
import { eq } from '@rapiq/core';

defineSchema<User, Actor>({
    name: 'user',
    fields: {
        allowed: ['id', 'name', 'salary'],
        validate: (field, actor) => field !== 'salary' ||
            eq('realm_id', actor.realmId),
    },
});
```

For an actor of realm `a`, `fields=id,salary` then returns:

```typescript
// without the condition
[{ id: 1, salary: 100 }, { id: 2, salary: 200 }]
// with eq('realm_id', 'a'): user 2 belongs to realm b
[{ id: 1, salary: 100 }, { id: 2 }]
```

The condition never removes a row; it only omits the value on the rows that fail it. `@rapiq/adapter-memory` applies it while projecting; the database backends project the column and rely on a post-fetch pass, which the `findMany()` / `findManyAndCount()` runners of the typeorm, prisma and drizzle adapters run for you. Details and the fail-open caveat: [Condition verdicts](/guide/schemas#condition-verdicts).

A condition also resists composition. In a [merge](/guide/merging-queries) the left side's field survives a name collision; when the right side's field carries a condition the survivor would not keep (it has none, or a different one), the merge throws a `MergeError` (`ErrorCode.FIELDS_CONDITION_DISCARDED`) instead of silently widening disclosure. The reverse is fine: a surviving field with a condition next to an incoming one without keeps its condition. A name listed twice in one `Fields` node follows the same rule when the projection is resolved: the first occurrence survives, and a later one carrying a condition the first would not keep throws.

## Wildcards {#wildcards}

A [wildcard entry](/guide/schemas#wildcards) (`allowed: ['id', 'attributes.*']`) admits every key below its prefix: `fields=id,attributes.department,attributes.app.theme` (or `fields[attributes]=department,app.theme`) selects those keys, each judged by the hooks under its full name.

A wildcard names no key, so it never expands into the projection: without a `fields` input the schema projects its `default`, or the `allowed` entries other than the wildcard. To read the keys by default, list the prefix itself in `default` (`default: ['id', 'attributes']`).

The prefix alone is a **whole-prefix read**: `fields=attributes` reads every key below it. Only `fields` names one: the prefix is no relation, so an include of it (`include=attributes`) is refused like a relation the schema does not permit. Its keys are only known once loaded, so the hooks judge the read once, at parse time, under its wildcard entry: the governing schema's `fields.validate` / `validateMany` hook sees the name `attributes.*` (below a relation, with the relation path as its [scope](/guide/schemas#where-the-key-sits-the-scope-argument); a `default` entry such as `user.attributes` is judged by the related `user` schema). The verdict decides:

| Verdict for `attributes.*` | Meaning |
|---|---|
| `true` | The read returns every key below the prefix. |
| `false` / `undefined` | The read is rejected like any rejected field: dropped, or `KEY_VALIDATE_REJECTED` under `throwOnFailure`. A read the schema projects itself (its `default`) is dropped silently. |
| an `ICondition` | The read's **name suffix condition** (`Field.nameSuffixCondition`): it hides the keys whose suffix after `attributes.` fails it. Every leaf names `ITSELF` (`$this`), which stands for one suffix (`department` for `attributes.department`, `app.theme` for `attributes.app.theme`); a condition naming any other field is refused like a rejection. |

```typescript
import { ITSELF, eq, not } from '@rapiq/core';

defineSchema<User, Actor>({
    name: 'user',
    fields: {
        allowed: ['id', 'name', 'attributes.*'],
        validate: (name, actor) => (name === 'attributes.*' ?
            not(eq(ITSELF, 'salary_band')) :
            true),
    },
});
```

Applied to `fields=id,attributes`, that condition would change the result like this:

```typescript
// without the condition
{ id: 1, attributes: { department: 'sales', salary_band: 'C' } }
// with not(eq(ITSELF, 'salary_band'))
{ id: 1, attributes: { department: 'sales' } }
```

A name suffix condition never removes a row. The post-fetch pass that also hides field values (`@rapiq/adapter-memory`'s `redactFieldConditions`, or the copying `applyFieldConditions`) enforces it on the map at the field, comparing keys case-sensitively, whether the map is a column (`attributes` stored as JSON) or was mounted by a [key resolver](/guide/key-resolvers) (`@rapiq/adapter-memory` applies it while projecting). No built-in key resolver narrows its load by the condition, since a database collation or `LIKE` may compare keys differently: every key is loaded and the pass hides it. The `findMany()` / `findManyAndCount()` runners of the typeorm, prisma and drizzle adapters run it once the keys are mounted, and so does the output's `complete()` after a fetch of your own (on `@rapiq/adapter-sql`, run `redactFieldConditions` or `applyFieldConditions` of `@rapiq/adapter-memory` once your loads merged). Two whole-prefix reads of one map (from two merged queries, say) hide a key either one hides: their conditions are conjoined. A query carrying one is not [cacheable](/guide/cache#what-is-not-cached).

A named key below the prefix (`fields=attributes.department`) is judged per name as before: the hook sees `attributes.department`, and a condition verdict becomes its `Field.condition`, which hides that key's value on some rows. So the hook sees `attributes.<key>` for a named read and `attributes.*` for a whole-prefix read, and should answer the two consistently: rapiq has no condition evaluator to cross-check a name suffix condition against the per-key verdicts.

An exclusion below a whole-prefix read (`fields=attributes,-attributes.salary`) stays on the parsed fields as an exclusion, so the read can subtract it; without the whole-prefix read an exclusion of a key subtracts nothing.

A name suffix condition never reaches the wire: `encode()` throws `FEATURE_UNSUPPORTED` (`fields:name-suffix-condition`), as for a `Field.condition`. [`mergeQueries`](/guide/merging-queries) keeps a name suffix condition from either side; when both sides carry one, they compose with `and()`, so a key is returned only if both keep it.

### Key-value relations (removed) {#key-value-relations}

`fields[attributes]=department,app.theme` keeps its spelling: it names keys below a wildcard prefix, judged by the fields hook as `attributes.department`. It no longer implies an include, and the whole map is read with `fields=attributes`; see the [migration note](/guide/relations#key-value-relations).

## Keys served by a key resolver {#key-value-table-fields}

A name that is no column, such as a value computed from columns, a value of another service or a `(name, value)` row of a side table, is served by a [key resolver](/guide/key-resolvers) of its schema, declared on the schema or registered with the adapter: a flat name (`locale`, `fullName`) reads like a column, a prefix serves every key below a [wildcard prefix](#wildcards). One resolver serves the records of its schema at the root and below every relation reaching them (`fields[user]=locale`), on all five adapters. A served key can be selected; it can be filtered on only when its resolver supports filtering (a key-value table always, a computed key with a `filter`, a remote key never: `filters:key-resolver`, a 400). It cannot be sorted, grouped or aggregated by, and it is no relation to include.

## On violation

Disallowed or invalid field input is dropped silently; with [`throwOnFailure`](/guide/schemas#failure-behavior-drop-vs-throw) it fails the parse instead (`FieldsParseError` from `parseFields`, the general `ParseError` from a whole-query parse, each carrying the rejection on its [issue trace](/guide/errors#issue-traces)).
