# @rapiq/adapter-kit

Shared building blocks for **adapter authors**: the backend-independent logic two or more adapters share, so every backend agrees on what a query loads and mounts. The adapters depend on it; an application never imports it.

```sh
npm install @rapiq/core @rapiq/adapter-kit
```

The package follows an independent `0.x` release policy, and every export may change in a minor release. It holds no backend code: an adapter implements the [key resolver](/guide/key-resolvers) seam of `@rapiq/core` for its own storage and calls into the kit for the rules.

## Key loads

The loads of a record read, whatever the storage: an adapter asks its resolvers for loads, runs them and hands the rows back to the resolver each came from.

| Export | Rule |
|---|---|
| `KeyResolverRegistry` | the key resolvers of one adapter: `resolve(name)` reads a key by the relation paths the adapter knows, longest first (`resolveKey()` of `@rapiq/core`), in the adapter's context; `validate()` runs each resolver's optional `validate` hook once, when the adapter is constructed, then, with the option `storedKeys` (the columns and relations of every scope a query reaches), refuses a resolver without such a hook claiming one (`key-resolver:overlap`) |
| `collectStoredKeys(options)` | the `storedKeys` of an adapter's metadata: every field of the owner of the root and, walking the relations breadth-first, of each owner reached, at the first relation path reaching it |
| `filterKey(resolver, key, plan, context)` | the fragment of a filter leaf on a claimed key; a resolver without `filter` serves keys no filter reads, so the leaf is refused with `AdapterError.keyResolverUnsupported('filters', key)`, traced at the key (a 400) |
| `KeyLoad` / `KeyLoaded` | the generic load shape (`scope`; `parentKey`, the property a read correlates on, left out by a load reading no rows; `requires`, the columns of the scope its mount reads; a backend adds what it runs, a load without it mounting with no rows) and what `IKeyResolver.mount` receives for one load (`load`, `rows`, `parentOf`, undefined without a parent key, and the `round` it belongs to: what two loads of one round mount onto a record adds up, a later round replaces it) |
| `assertKeyLoadParentKey(load, reads)` | a load reading rows without a parent key is refused (`key-load:parent-key`): it would never read |
| `KeyLoadPlan` / `KeyLoadSet` | the loads of one read with their resolvers, the keys appended to the selection only for them (parent keys, required columns) and the scopes selecting such a key on their own (`selected`); the set reads parent ids per scope, merges each load through its resolver's `mount` and strips the appended keys after the last merge (a record a selecting scope reaches keeps the key). `hydrate()` is one round: every read of it starts at once, the merges run in plan order. A repeated `merge()` of a load starts the next round, which puts the stripped keys back on the records for its mounts and strips them after its own last merge. `merge()` takes the rows or a Promise of them. A merge failing (its rows rejecting, its mount throwing or rejecting) strips the appended keys right away and leaves the load to merge in the same round, a retry putting them back first; `hydrate()` fails the same way. `merge()` takes the plan's own items (also `set.items`); any other is refused with `featureUnsupported('key-load:item')`. The merges of one set run one at a time: a merge overlapping an unfinished merge (rows or mount pending) or a running `hydrate()` of the set is refused with `featureUnsupported('key-load:overlap')` |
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
| `isKeyValueMap(value)` | whether a value is a map a prefix mount wrote (of any copy of the package): the post-fetch pass of `@rapiq/adapter-memory` reads a named key of such a map (`attributes.app.theme`) as its literal entry `app.theme`, judged on the record carrying the map |
| `selectKeyValueReads(mount, request, serves)` | which names a record read loads per scope (see below) |
| `assertKeyValueOverlap(items)` / `assertKeyValueNames(mount, names)` | two sources of one owner serving one name, or a source serving a name (or named by a prefix) its owner stores itself: a configuration fault (`key-value:overlap`). Each item is one source, even when two items share a mount instance |
| `BaseKeyValueResolver` | `has` / `planLoads` / `mount` of an `IKeyResolver` over a source; a backend adds the scopes it serves, the filter fragment, its load form (a `KeyValueLoad`) and the parent id of a row |
| `planKeyValueLeaf(source, key, plan)` / `renderKeyValueLeaf(leaf, render)` | a filter leaf on a served key as an existence check over the rows of its stored name: `eq`, `ne`, `in`, `nin` and the null checks, the operands in their stored form (`encode`; `keyValueInvalid` for one it refuses), folding only an operand that was a string; every other operator `operatorUnsupported`, the prefix itself `filters:key-resolver-prefix` (traced at the key, like `keyValueInvalid`). `render` composes the leaf from `exists(operands, negated)`, `and` and `or`, so every negated form is the exact complement of its twin |
| `createServedKeys(mounts)` | the keys a set of mounts serves, for a check of a schema against an owner: `has(key)` (a flat name, `<prefix>.<key>`) and `hasPrefix(name)` |

### What a record read loads

`selectKeyValueReads()` applies the rules every adapter shares:

- A scope read **without a fieldset** (the root, or an included relation) loads every flat name of a source serving it.
- A **fieldset** loads only the names it requests; a fieldset of columns only loads none.
- **Exclusions** subtract from the keys a read returns: a flat selection requests fewer names, a whole-prefix load still fetches the excluded keys and the mount skips them.
- A relation **joined only for a filter** loads nothing.
- A **whole-prefix read** (`fields=attributes`) fetches every key below the prefix; a read without a fieldset never loads a prefix. The mount mounts each fetched key under its own name, skipping the excluded names; hiding the keys its [name suffix condition](/guide/fields#wildcards) fails is the consumer's post-fetch pass, [`applyFieldConditions`](/guide/key-resolvers#hidden-keys-are-hidden-after-the-fetch).

A load narrows only by the positive names of a selection (`in (<names>)`): under any collation that returns a superset of the rows the mount takes, since the mount takes only the exact requested names (a case-insensitive collation answering `in ('department')` with a `DEPARTMENT` row mounts nothing for it). Exclusions and a name suffix condition never narrow a load: under a case-insensitive collation or `LIKE`, `not in ('salary')` or `not like 'app.%'` would drop `SALARY` or `APP.secret`, which the case-sensitive mount and post-fetch pass keep. The selection carries the excluded names for the mount to skip.

## Relations of rows

A backend that nests relations in the records it returns (prisma `include`, drizzle `with`) reads `(name, value)` rows as a to-many relation of their owner, selected with the records.

| Export | Rule |
|---|---|
| `KeyRelationLoad` / `KeyRelationLoaded` | a load of such a backend: its `scope`, the `relation` of rows selected with the records (with `args`, `true` by default), the fields of the scope its mount reads (`requires`); a load without a relation reads no rows. The mount receives the load, the `rows` of its relation read off the records and `parentOf(row)`, the record a row was read off |
| `BaseKeyRelationResolver` | the key resolver over the rows of a relation (`owner`, `relation`, `keyField`, `valueField` and the source options): serves the scopes whose owner `context.ownerOf(scope)` names, refuses in `validate` two resolvers of one owner reading one relation (`key-value:relation-shared`), an overlap and a name the owner has a field of (`key-value:overlap`), renders a filter leaf as a relation filter, loads the relation per selection (`{ where }` restricted to the row `condition` and the requested names) and mounts the rows read off each record. A backend adds four render hooks: the relation filter and its negation, the equality on the stored name, the equality on the value (with its case fold) and the non-null check; its `where` combines with `{ AND }` and `{ OR }` |
| `isKeyRelationResolver(input)` | the brand of such a resolver, across copies of the package |
| `planKeyRelationLoads(keyResolverRegistry, query, relationPaths, isSelected)` | the loads of a record read by the shared rules; the relation of rows belongs to the load, so a query requesting it itself, or a caller's base selecting it (`isSelected(scope, relation)`), is refused with `key-value:relation-selected`: traced at the include or the field the request named (`AdapterError.keyResolverRelationSelected`, a 400), untraced for a field condition reading it or the base (the server's own, a 500) |
| `KeyRelationHydrator` / `createKeyRelationHydrator(items, appended)` | the `hydrate` step: mounts every load onto the records of its scope, then removes the relations of rows and the fields `appended` to the selection only for the loads (a load's `requires` the fieldset did not pick). A record is done once every load mounted onto it, and a later call skips it; a call overlapping one in progress waits for it, and a failed call (a mount throwing or rejecting) leaves its records, the appended fields included, for a retry, which mounts only the loads that did not mount yet |
