# @rapiq/adapter-kit

Shared building blocks for **adapter authors**: the backend-independent logic two or more adapters share, so every backend agrees on what a query loads and mounts. The adapters depend on it; an application never imports it.

```sh
npm install @rapiq/core @rapiq/adapter-kit
```

Every export may change in a minor release. It holds no backend code: an adapter implements the [key resolver](/guide/key-resolvers) seam of `@rapiq/core` for its own storage and calls into the kit for the rules.

## Key loads

The loads of a record read, whatever the storage: an adapter asks its resolvers for loads, runs them and hands the rows back to the resolver each came from.

| Export | Rule |
|---|---|
| `KeyResolverSet` | the key resolvers of one adapter: `resolve(name)` reads a key by the relation paths the adapter knows, longest first (`resolveKey()` of `@rapiq/core`), in the adapter's context; `validate()` runs each resolver's optional `validate` hook once, when the adapter is constructed |
| `KeyLoad` / `KeyLoaded` | the generic load shape (`scope`, `parentKey`; a backend adds what it runs) and what `IKeyResolver.mount` receives for one load (`load`, `rows`, `parentOf`, and the `round` it belongs to: what two loads of one round mount onto a record adds up, a later round replaces it) |
| `KeyLoadPlan` / `KeyLoadSet` | the loads of one read with their resolvers, the parent keys appended to the selection only for them and the scopes selecting such a key on their own (`selected`); the set reads parent ids per scope, merges each load through its resolver's `mount` and strips the appended keys after the last merge (a record a selecting scope reaches keeps the key). `hydrate()` is one round; a repeated `merge()` of a load starts the next, which again keeps the appended keys until its own last merge. A merge counts in the round it started in, also when its mount finishes after the next round started; a superseded round finishing while the next one still merges leaves its records to it, stripped after its last merge. `merge()` takes the plan's own items (also `set.items`); any other is refused with `featureUnsupported('key-load:item')` |
| `normalizeParentKey` / `collectScopeRecords` | numbers, bigints and binary ids compared in one form; the records a relation path reaches from the root records |

## Key-value sources

Keys stored as `(name, value)` rows of a side table, at the root and on joined relations.

```typescript
import { BaseKeyValueResolver, defineKeyValueSource } from '@rapiq/adapter-kit';

const source = defineKeyValueSource({ prefix: 'attributes' });
// source.mount, source.keyColumn = 'name', source.valueColumn = 'value',
// source.decode(row) = row.value, source.encode(operand) = { value: String(operand) }
```

| Export | Rule |
|---|---|
| `defineKeyValueSource(options)` | `keys` (flat names) or `prefix` (a wildcard map, `'attributes.*'`), the `name` / `value` columns, a row `condition`, `decode` and `encode` with defaults. A flat key must be one free-form key segment and a prefix a valid wildcard prefix, else `featureUnsupported('key-value:key')` / `key-value:prefix` |
| `flatKeyValueMount(names)` | flat properties of the record; a requested name without a row mounts `null` |
| `prefixKeyValueMount(prefix)` | a map under the prefix, every key below it (dots included); a key without a row is absent, a record without rows gets `{}`, and a record mounted twice in one round (reached through two scopes) carries the keys of both, while a later round replaces the map |
| `selectKeyValueReads(mount, request, serves)` | which names a record read loads per scope (see below) |
| `assertKeyValueOverlap(items)` / `assertKeyValueNames(mount, names)` | two sources of one owner serving one name, or a source serving a name (or named by a prefix) its owner stores itself: a configuration fault (`key-value:overlap`). Each item is one source, even when two items share a mount instance |
| `BaseKeyValueResolver` | `has` / `load` / `mount` of an `IKeyResolver` over a source; a backend adds the scopes it serves, the filter fragment, its load form (a `KeyValueLoad`) and the parent id of a row |

### What a record read loads

`selectKeyValueReads()` applies the rules every adapter shares:

- A scope read **without a fieldset** (the root, or an included relation) loads every flat name of a source serving it.
- A **fieldset** loads only the names it requests; a fieldset of columns only loads none.
- **Exclusions** subtract from the keys a read returns: a flat selection requests fewer names, a whole-prefix load still fetches the excluded keys and the mount skips them.
- A relation **joined only for a filter** loads nothing.
- A **whole-prefix read** (`fields=attributes`) fetches every key below the prefix; a read without a fieldset never loads a prefix. The mount mounts each fetched key under its own name, skipping the excluded names; hiding the keys its [name suffix condition](/guide/fields#wildcards) fails is the consumer's post-fetch pass, [`applyFieldConditions`](/guide/key-resolvers#hidden-keys-are-hidden-after-the-fetch).

A load narrows only by the positive names of a selection (`in (<names>)`): under any collation that returns a superset of the rows the mount takes, since the mount takes only the exact requested names (a case-insensitive collation answering `in ('department')` with a `DEPARTMENT` row mounts nothing for it). Exclusions and a name suffix condition never narrow a load: under a case-insensitive collation or `LIKE`, `not in ('salary')` or `not like 'app.%'` would drop `SALARY` or `APP.secret`, which the case-sensitive mount and post-fetch pass keep. The selection carries the excluded names for the mount to skip.
