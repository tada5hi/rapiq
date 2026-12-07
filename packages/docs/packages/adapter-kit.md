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
| `KeyResolverRegistry` | the key resolvers of one adapter, by the name of the schema whose records they serve (`defineKeyResolvers()` of `@rapiq/core`), bound to a read, the resolvers of a path are those its schema object declares (`defineSchema({ keyResolvers })`), then the adapter's, then the read's, each once and checked as one list: `bindRead({ resolvers, schema, registry })` binds it to one read (the read's own map added after the adapter's, the schema of each relation path walked from `schema` through `registry.resolve()`; `key-resolver:schema` with resolvers but no `schema`) and always answers a registry, `isEmpty()` without resolvers (`forRead()` answers undefined then); bound through a read's registry it continues that read with its resolvers and schema (`clear: false`); `resolve(name)` reads a key by the relation paths the adapter knows, longest first, through the resolvers of the schema of each path's records (`resolveKey()` of `@rapiq/core`), and, with the option `isStored(key)` (whether the records at the key's path store its name themselves: a column, a relation), refuses a resolver claiming such a key (`key-resolver:overlap`), as the planned loads do a read without a fieldset that would mount such a name; `validate()` runs each resolver's optional `validate` hook against the resolvers of its schema, once, when the adapter is constructed |
| `planKeyFilters(condition, options)` | the one pre-pass every adapter plans its filter with: `planCondition()` with the read's case policy, then every leaf on a claimed key whose resolver answers a condition (`IKeyResolver.condition`, a computed key's `filter`) replaced by it, before the adapter's own pipeline (negation distribution, interpretation). The resolver gets the positive leaf relative to its records; the answer is placed at the key's relation path, planned with the key's case policy (an empty `and()` every record, an empty `or()` none), pinned to related records that exist (`ne('<path>.id', null)`) and negated with the null-inclusive complement for a negated leaf. An answer that is no condition, reads a claimed key, crosses a to-many relation (`isToMany`) or holds a condition of the application's own class, an `elemMatch` interior included, is refused with `filters:key-resolver-condition` (a 500) |
| `filterKey(resolver, key, plan, context, path, isFragment?)` | the backend fragment of a leaf the pre-pass left: a resolver without `filter` serves keys no filter reads, so the leaf is refused with `AdapterError.keyResolverUnsupported('filters', key)`, traced at the key (a 400); an answer `isFragment` refuses with `filters:key-resolver-fragment` (a 500) |
| `KeyLoad` / `KeyLoaded` | the generic load shape (`reference`, the property a read correlates on or several (`['lat', 'lon']`; a list naming one column twice is that column), left out by a load reading no rows; `requires`, the columns of its records its mount reads; a backend adds what it runs, a load without it mounting with no rows; the plan item carries the relation `path` of its records) and what `IKeyResolver.mount` receives for one load (`load`, `rows`, `referenceOf(record)`, the reference of a record, undefined without one, and the `round` it belongs to: what two loads of one round mount onto a record adds up, a later round replaces it) |
| `assertKeyLoad(load, reads, selectsPath?)` | refuses, when the loads are planned, a load reading rows without a reference (`key-load:reference`: it would never read) and a load whose reference or required column is no property of its records (`key-load:reference`, `key-load:requires`): a dotted path or a name with an escaped dot only passes when `selectsPath(key)` says the adapter selects and strips it (an embedded column), by default none does |
| `KeyLoadPlan` / `KeyLoadSet` | the loads of one read with their resolvers, the keys appended to the selection only for them (references, required columns) and the relation paths selecting such a key on their own (`selected`); the set reads the references per path (`referenceIds()`, also of a stripped reference), merges each load through its resolver's `mount`, putting the appended keys back for the mount and stripping them after every merge, whether it succeeded or failed (a record a selecting path reaches keeps the key). `hydrate()` is one round: its loads run in plan order, each reading for the references its records carry once the earlier loads merged. A repeated `merge()` of a load starts the next round. `merge()` takes the rows or a Promise of them; a failed merge leaves the load to merge in the same round. `merge()` takes the plan's own items (also `set.items`); any other is refused with `featureUnsupported('key-load:item')`. The merges of one set run one at a time: a merge overlapping an unfinished merge (rows or mount pending) or a running `hydrate()` of the set is refused with `featureUnsupported('key-load:overlap')` |
| `ReferenceIndex` / `collectLoadKeys` | the references of the records of one load: the distinct values of one column, or one object per distinct combination of several (compared by type and value, a value no string, number, bigint, boolean, date or binary refused with `key-load:reference`), one reference per distinct value or combination for the life of the index, which every `collect()` and `of(record)` answer; the columns a load reads off its records (its reference columns, then its `requires`), which a narrowed selection gains and drops again |
| `readKeyPath(record, key)` | the own value at the path a load key names (`identity.id` a property of the embedded `identity`, `a\.b` the one property `a.b`), as every adapter reads a reference or required column; undefined when the path is missing |
| `normalizeReference` / `collectPathRecords` | the form the rows of a key-value source and the records they point at are matched in: the type-tagged form of `ReferenceIndex` (equal dates meet), a numeric or binary key widened to meet its string form (a pg int8 foreign key next to an int4 primary key), any other value only itself (a parent record); the records a relation path reaches from the root records |

## Key-value sources

The mounts below, `assertKeyMountOverlap()` and the generic resolvers (`defineComputedKey()`, `defineRemoteKey()`) live in `@rapiq/core`, since a generic resolver serves its names through them; a resolver names what it serves through `IKeyResolver.keyMount`, which the registry, the overlap checks and the schema checks read. The mounts refuse a name with `key-resolver:name` and the overlap check with `key-resolver:overlap`; a key-value source refuses its own with the `key-value:*` ids below.

Keys stored as `(name, value)` rows of a side table, at the root and on joined relations.

```typescript
import { BaseKeyValueResolver, defineKeyValueSource } from '@rapiq/adapter-kit';

const source = defineKeyValueSource({ prefix: 'attributes' });
// source.mount, source.keyColumn = 'name', source.valueColumn = 'value',
// source.filterColumn = 'value',
// source.decode(row) = row.value, source.encode(operand) = { value: String(operand) }
```

| Export | Rule |
|---|---|
| `defineKeyValueSource(options)` | `keys` (flat names) or `prefix` (a wildcard map, `'attributes.*'`), the `name` / `value` columns, the filter column (default the value column), a row `condition`, `decode` and `encode` with defaults. A flat key must be one free-form key segment and a prefix a valid wildcard prefix, else `featureUnsupported('key-value:key')` / `key-value:prefix` |
| `flatKeyMount(names)` (`@rapiq/core`) | flat properties of the record; a requested name without a row mounts `null` |
| `prefixKeyMount(prefix)` (`@rapiq/core`) | a map under the prefix, every key below it (dots included); a key without a row is absent, a record without rows gets `{}`, and a record mounted twice in one round (reached through two relation paths) carries the keys of both, while a later round replaces the map |
| `isKeyMap(value)` (`@rapiq/core`) | whether a value is a map a prefix mount wrote (of any copy of the package): the post-fetch pass of `@rapiq/adapter-memory` reads a named key of such a map (`attributes.app.theme`) as its literal entry `app.theme`, judged on the record carrying the map |
| `projectKeyRead(mount, request)` (`@rapiq/core`) | which names a record read loads at one relation path (see below) |
| `BaseKeyValueResolver` | `has` / `planLoads` / `mount` of an `IKeyResolver` over a source; a backend adds the filter fragment, its load form (a `KeyValueLoad`) and the reference a row points at (`referenceOfRow`) |
| `planKeyValueLeaf(source, key, plan)` / `renderKeyValueLeaf(leaf, render)` | a filter leaf on a served key as an existence check over the rows of its stored name: `eq`, `ne`, `in`, `nin` and the null checks, the operands in their stored form (`encode`, every form of a list an operand of its own, or-ed; `keyValueInvalid` for an operand it refuses or turns into an empty list), folding only an operand that was a string and that `encode` did not mark `fold: false`; every other operator `operatorUnsupported`, the prefix itself `filters:key-resolver-prefix` (traced at the key, like `keyValueInvalid`). `render` composes the leaf from `exists(operands, negated)`, `and` and `or`, so every negated form is the exact complement of its twin |
| `createServedKeys(mounts)` | the keys a set of mounts serves, for a check of a schema against its entity, model or table: `has(key)` (a flat name, `<prefix>.<key>`) and `hasPrefix(name)` |
| `refuseKeyValueOverlap(name)` | the refusal of two key-value sources of one schema serving the key `name` (`featureUnsupported('key-value:overlap')`), passed to `assertKeyMountOverlap(mounts, refuse)` by the `validate` of a storage resolver |

### What a record read loads

`projectKeyRead()` of `@rapiq/core` applies the rules every adapter shares:

- Records read **without a fieldset** (the root, or an included relation) load every flat name of a source serving them.
- A **fieldset** loads only the names it requests; a fieldset of columns only loads none.
- **Exclusions** subtract from the keys a read returns: a flat projection requests fewer names, a whole-prefix load still fetches the excluded keys and the mount skips them.
- A relation **joined only for a filter** loads nothing.
- A **whole-prefix read** (`fields=attributes`) fetches every key below the prefix; a read without a fieldset never loads a prefix. The mount mounts each fetched key under its own name, skipping the excluded names; hiding the keys its [name suffix condition](/guide/fields#wildcards) fails is the consumer's post-fetch pass, [`applyFieldConditions`](/guide/key-resolvers#hidden-keys-are-hidden-after-the-fetch).

A load narrows only by the positive names of a projection (`in (<names>)`): under any collation that returns a superset of the rows the mount takes, since the mount takes only the exact requested names (a case-insensitive collation answering `in ('department')` with a `DEPARTMENT` row mounts nothing for it). Exclusions and a name suffix condition never narrow a load: under a case-insensitive collation or `LIKE`, `not in ('salary')` or `not like 'app.%'` would drop `SALARY` or `APP.secret`, which the case-sensitive mount and post-fetch pass keep. The projection carries the excluded names for the mount to skip.

## Relations of rows

A backend that nests relations in the records it returns (prisma `include`, drizzle `with`) reads `(name, value)` rows as a to-many relation of the records they hang off, selected with the records.

| Export | Rule |
|---|---|
| `KeyRelationLoad` / `KeyRelationLoaded` | a load of such a backend (a `KeyLoad`): the `relation` of rows selected with the records (with `args`, `true` by default) or a `fetch(referenceIds)` reading the rows for the `reference` of its records (never both: `key-load:read`), the fields of its records its mount reads (`requires`); a load with neither reads no rows. The mount receives the `KeyLoaded` shape (the load, the `rows`, `referenceOf(record)`) plus `recordOf(row)`, the record a row of a relation was read off |
| `BaseKeyRelationResolver` | the key resolver over the rows of a relation of the records of the schema it is registered under (`relation`, `keyField`, `valueField`, `filterField` and the source options): refuses in `validate` two resolvers of one schema reading one relation (`key-value:relation-shared`) and an overlap (`key-value:overlap`), renders a filter leaf as a relation filter, loads the relation per projection (`{ where }` restricted to the row `condition` and the requested names) and mounts the rows read off each record. A backend adds four render hooks: the relation filter and its negation, the equality on the stored name, the equality on the value (with its case fold) and the non-null check; its `where` combines with `{ AND }` and `{ OR }` |
| `isKeyRelationResolver(input)` | the brand of such a resolver, across copies of the package |
| `planKeyRelationLoads(keyResolverRegistry, query, relationPaths, isSelected)` | the loads of a record read by the shared rules; the relation of rows belongs to the load, so a query requesting it itself, or a caller's base selecting it (`isSelected(path, relation)`), is refused with `key-value:relation-selected`: traced at the include or the field the request named (a 400), untraced for a field condition reading it or the base (the server's own, a 500); a load referencing or requiring a dotted path is refused with `key-load:reference` or `key-load:requires` |
| `KeyRelationHydrator` / `createKeyRelationHydrator(items, appended)` | the `hydrate` step: reads (a load's `fetch`, for the references of its records, skipped without any) and mounts every load onto the records at its relation path, one after the other, then removes the relations of rows and the fields `appended` to the selection only for the loads (a load's reference and `requires` the fieldset did not pick). A record is done once every load mounted onto it, and a later call skips it; a call overlapping one in progress waits for it, and a failed call (a mount throwing or rejecting) removes both from its records as well, so a caller answering them anyway leaks neither, and leaves them for a retry, which puts both back and mounts only the loads that did not mount yet |
