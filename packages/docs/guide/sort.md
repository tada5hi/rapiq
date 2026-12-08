# Sorts

Order the collection by one or more keys, ascending or descending.

| | |
|---|---|
| URL key | `sort` |
| AST nodes | `Sorts` / `Sort { name, operator: 'ASC' \| 'DESC' }` |
| Schema options | `allowed`, `default`, `mapping`, `relations`, `validate` / `validateMany` |

## On the wire

```txt
sort=-age                     `-` prefix = descending
sort=name,-age                multiple keys, applied in order
sort=items.id                 relation field
```

::: tip Naming
The input key is `sorts`, matching the `Query.sorts` AST property and the
`FieldsSchema`/`FiltersSchema` naming of the other parameters. The older
`sort` key is still accepted and will be removed in 3.0. The URL wire
parameter stays `sort`, exactly as `filters` is carried as `filter`.
Supplying both `sorts` and `sort` in the same input throws `KEY_AMBIGUOUS`,
unconditionally and regardless of `throwOnFailure`, on `defineQuery`,
`defineSchema` and every parser/codec `parse()`/`decode()` call: the two
spellings name one parameter, and picking a winner would silently drop
the other.
:::

Parser input shapes:

```typescript
{ sorts: '-age' }                              // string
{ sorts: 'name,-age' }                         // comma list
{ sorts: ['name', '-age'] }                    // array
{ sorts: { name: 'ASC', age: 'DESC' } }        // record (case-insensitive)
{ sorts: { id: 'DESC', items: { id: 'ASC' } } } // nested record
```

## Building in code

```typescript
defineQuery<User>({ sorts: '-age' });
defineQuery<User>({ sorts: { created_at: 'DESC', realm: { name: 'ASC' } } });

defineSorts<User>(['-age']);   // standalone fragment
```

Keys are checked against the record type.

## Relation fields

`relation.field` keys (or nested records) sort by a related record's field. The relation must be listed in the schema's `sorts.relations` (which defaults to `relations.allowed`); it does not have to be requested via [relations](/guide/relations). A relation outside the list is a `keyPathNotAllowed` violation (dropped, or thrown under `throwOnFailure`). Without any list a relation is permitted only when the schema declares it (in `schemaMapping`) or a `sorts.allowed` entry names a path through it, and none at all when the schema is [strict](/guide/schemas#strict-mode); a schema registered under the name of an undeclared segment is never reached. The field validates against the related schema via [`schemaMapping`](/guide/schemas#the-registry-relations).

## Wildcards

A [wildcard entry](/guide/schemas#wildcards) in `sorts.allowed` (`'attributes.*'`) admits `sort=-attributes.app.theme`. Without one a key below the prefix is refused, even when `fields` or `filters` declare the wildcard.

## Schema options

```typescript
defineSchema<User>({
    sorts: {
        allowed: ['id', 'name', 'age'],
        default: { id: 'DESC' },
        mapping: { createdAt: 'created_at' },
    },
});
```

| Option | Description |
|---|---|
| `allowed` | Sortable field names. Omit to allow all; `[]` blocks the parameter. |
| `default` | Sort order applied when the client sends nothing valid. |
| `mapping` | Alias → field translation applied before validation. |
| `relations` | Relations a sort key may traverse (`relation.field` keys). Defaults to `relations.allowed`; see [Relation fields](#relation-fields). |
| `validate` / `validateMany` | Per-request [key hooks](/guide/schemas#validate-hooks-parse-context): accept or reject a sort key per actor. |
| `indexed` | Requested keys must form a leftmost prefix of one declared schema [index](/guide/schemas#indexes), in order; directions are ignored and keys must share one relation path. Replaces the removed nested-list form of `allowed`. |

## Validate hooks

A `validate` / `validateMany` hook runs once per client-requested sort key, against the schema that governs it (the target schema for dotted keys such as `items.id`) and before the [index policy](/guide/schemas#indexes) is applied. Schema `default`s are server-authored and bypass the hook. The general contract (verdicts, the scope argument, batching, sync/async) lives at [Validate hooks and parse context](/guide/schemas#validate-hooks-parse-context). The hook's `scope.parameter` is `'sorts'` (it used to be `'sort'`), so a hook factory shared with `fields` that branches on that value needs updating.

An ordering is not a row set, so there is no value an `ICondition` verdict could hide: a condition answer counts as a rejection for `sorts` (only a `fields` hook's condition hides a value on some rows).

## On violation

Disallowed or invalid sort input is dropped silently; with [`throwOnFailure`](/guide/schemas#failure-behavior-drop-vs-throw) it fails the parse instead (`SortsParseError` from `parseSorts`, the general `ParseError` from a whole-query parse, each carrying the rejection on its [issue trace](/guide/errors#issue-traces)).

## In a grouped query

When a query carries [groups or aggregates](/guide/grouping#grouped-mode), sorts may name output keys only (`sort=-count`, `sort=createdAt`, `sort=sumAmount`); record columns and relation paths are rejected under the usual drop or throw policy. The schema's `default`, `validate` / `validateMany` and `indexed` do not apply. Every group key the sort does not name is appended ascending as a tie-breaker, so the order is total and `offset` paging is stable; without a sort, rows are ordered by every group key ascending. Where a `null` group lands differs by engine ([details](/guide/grouping#grouped-mode)).
