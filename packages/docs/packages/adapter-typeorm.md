# @rapiq/adapter-typeorm

Applies a parsed [`Query`](/guide/query-ast) directly to a TypeORM `SelectQueryBuilder`: filters become parameterized `WHERE` conditions, relations become joins, fields/sorts/pagination map to `select`/`orderBy`/`take`+`skip`.

```sh
npm install @rapiq/core @rapiq/adapter-sql @rapiq/adapter-memory @rapiq/adapter-typeorm
```

`@rapiq/adapter-memory` is a required peer: the runners apply [field conditions](#field-visibility-gates) with it.

## Usage

```typescript
import { TypeormAdapter } from '@rapiq/adapter-typeorm';

const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');

const adapter = new TypeormAdapter({
    queryBuilder,
    relations: { joinAndSelect: true },
});

const [entities, total] = await adapter.findManyAndCount<User>(query);
```

The `queryBuilder` (the builder to write into) is bound at construction. `findMany(query)` reads the entities the query selects, `findManyAndCount(query)` the entities plus the number of matches before pagination (TypeORM's `getManyAndCount()`). Each runs the whole read: it applies the query to the builder, fetches, loads the keys of the [key resolvers](#key-value-table-fields) and hides the values the [field conditions](#field-visibility-gates) deny. A failing read or mount of a key load rejects the call; a second call on the same builder reads again. The pagination for a response `meta` block is the query's own, `query.pagination`.

### Your own fetch

`execute(query)` is the step underneath: it walks the parsed `Query`, collects the state into its sub-adapters, applies it to the builder and returns the applied pagination plus `complete`. Use it when the fetch is yours: `getManyAndCount()`, `getOne()` (as a one-element array), a page fetched in batches, more conditions on the builder after the query, or a call the runners do not make. Finish the entities with `complete`, the step the runners take after their fetch:

```typescript
const output = adapter.execute(query);

const [entities, total] = await queryBuilder.getManyAndCount();

// a check of your own reads the entities here
await output.complete(entities);

res.json({ data: entities, meta: { total, ...output.pagination } });
```

`complete(entities)` works in place and resolves once done: it loads the keys of the key resolvers, hides the values the field conditions deny, and removes the internal [required columns](/guide/fields#required-columns), the columns selected only for a condition and the `select: false` required columns added to a level read whole. The entities and their relations stay instances of their classes. Skipping it ships a conditioned value, and an internal column, on every row. Between the fetch and `complete` the entities hold every column the read selected, internal ones included: the place for a per-row check that reads one; a check on a served key reads the records once `complete` resolved (or a runner's result), where the keys are mounted; a field condition cannot read one (`fields:condition-key-resolver`). Fetch entities, not raw rows (`getRawMany()`): the pass removes entity properties, which raw keys (`user_email`) are not. `complete` takes the entities of one read only, and a batch at a time is fine: each call finishes the entities it is given. The output's `hydrate`, which loads the keys alone, is deprecated in favor of `complete`. A relation hydrated key-only (`relations.hydrationMode: 'key'`) without a field of its own in the fieldset selects its primary key alone, required columns not included, so that it survives `GROUP BY <root>.id` on strict dialects; a fieldset naming one of its fields selects its required columns as well. A required column that is `select: false` (a column the entity's whole selection leaves out) on a level read whole, the root without a fieldset or a relation its join hydrates whole, is selected for the read when the adapter's `schema` (and `registry`, for a relation) declares it, and the runners remove it again: their result is what a whole read returns. After your own fetch it is on the entities, for a check that reads it, until `complete` removes it.

Builder state you set before `execute` is preserved: `WHERE` conditions stay (rapiq appends its filter tree with `AND`, and binds its parameters under a private namespace so caller bindings are never rebound), and a query that carries no sorts or pagination leaves a caller-owned `ORDER BY` / `take` / `skip` untouched. An application-owned tenant or authorization predicate therefore remains the baseline even when the client sends no filters. When the client *does* send sorts, fields or pagination, those replace the corresponding builder state; that is the request's job.

Construct the adapter **per request**, just like the `SelectQueryBuilder` you hand it: it holds per-call state. The shareable, long-lived part is your config, which you spread into the per-request options:

```typescript
// module scope: the reusable config
const config = { relations: { joinAndSelect: true } };

// per request: add the request's builder as `queryBuilder`
new TypeormAdapter({ ...config, queryBuilder }).execute(query);
```

By default each call clears the adapter's own accumulated state. The bound `queryBuilder`, however, is mutated in place (joins and the selected projection are not rolled back), so build a fresh adapter (with a fresh builder) per query rather than re-running one onto an already-applied builder. `execute` takes two per-call options as its second argument: `{ clear: false }` accumulates several queries' conditions onto the same builder, and `{ caseSensitive }` opts fields out of [case folding](#case-folding-column-types). A `{ clear: false }` read continues the previous one with its [key resolvers](/guide/key-resolvers#where-the-schema-of-a-path-comes-from) and its schema:

```typescript
adapter.execute(query, { clear: false });
```

The continuation keeps the relations of the earlier read hydrated: each joined relation is selected again by what the accumulated query hydrates now (whole, by its primary key, or not at all), so an include of the first read survives the select list the second one rebuilds, and an include or a whole pick of the second one hydrates a relation the first joined for a filter only.

## Options

```typescript
new TypeormAdapter({
    relations: {
        joinAndSelect: true,
        hydrationMode: 'full',
        joinType: 'left',
        onJoin: (path, alias, queryBuilder) => {
            queryBuilder.addGroupBy(`${alias}.id`);
        },
    },
});
```

| Option | Description |
|---|---|
| `relations.joinAndSelect` | Hydrate **every** joined relation, including those joined only for a filter or sort. Off by default; without it, a relation joined purely for filtering/sorting stays unselected (its columns are hydrated only when a `fields` path references them). The option widens *which* relations hydrate, never how much of one is selected: fieldset narrowing (below) applies under it the same way. |
| `relations.hydrationMode` | `'full'` (default) or `'key'`. Select granularity for the relations the adapter hydrates. `'full'` selects the whole subtree (`leftJoinAndSelect`) for a fieldset-free include; `'key'` selects only the relation's primary key (plain `leftJoin` + `addSelect(<alias>.<pk>)`), so the relation object is hydrated **id-only**. Use `'key'` to keep an `include`d relation defined under `GROUP BY <root>.id` on strict dialects; see the warning below. |
| `relations.joinType` | `'left'` (default) or `'inner'`. Left joins keep records whose relation is absent. |
| `relations.onJoin` | Invoked as `(path, alias, queryBuilder)` for every join the adapter applies, e.g. to `addGroupBy` per join when the root query is grouped. Skipped (pre-existing) joins don't trigger it. |
| `relations.relationAlias` | Derive the join alias for a relation path (default: collision-free length-prefixed segments, e.g. `role.realm` → `r4_role_5_realm`). Filter/sort/field references resolve against the same derivation. |

A hydrated relation is selected as a complete subtree only while the query carries no direct fieldset for it: a per-relation fieldset (a client-sent `fields[child]=...` or the child schema's `fields.default`/`allowed`) narrows the selection to exactly those columns plus the relation's primary key, so the relation object hydrates reliably even when every listed column is NULL. Picks belonging to a deeper relation never narrow the traversed prefix.

A paged read with a join (`take`/`skip` plus any joined relation) runs as TypeORM's two-query pagination, which needs the root primary key and every `ORDER BY` column in the selection. When the fieldset leaves one out (`fields=name&sort=-age`, say), the adapter projects it as a raw column under TypeORM's own alias: the paging query finds it, but it is never mapped onto the entities, so the response still carries only the requested fields. The adapter decides this when `execute()` runs, so add your own joins, ordering and `take`/`skip` to the builder before calling it.

Relations are validated against the entity metadata of the attached query builder: a requested relation that doesn't exist on the entity is ignored. Joins are applied idempotently: relations already joined on the query builder (by the adapter or by your own code, matched by alias) are skipped, so applying a query twice does not duplicate joins.

::: warning Alias convention
The exported `buildRelationAlias(path)` helper length-prefixes every segment: `realm` becomes `r5_realm`, and `role.realm` becomes `r4_role_5_realm`. This remains distinct even from a relation literally named `role_realm`. Fields, filters, sorts and joins all use the same derivation. Pre-existing joins are matched by that alias; use the helper for joins you apply yourself, or inject one convention via `relations.relationAlias`. Keep a custom derivation collision-free and within your database's identifier length limit.
:::

::: warning `include` + `GROUP BY <root>.id`
An `include`d relation **without a fieldset** is join-and-**selected as a complete subtree**, which adds *all* of the child's columns to the `SELECT` (this matches the [`@rapiq/adapter-memory`](/packages/adapter-memory) projection contract). Strict SQL dialects (postgres) reject those columns under a `GROUP BY <root>.id` pagination pattern (a `relations.onJoin` hook that adds `addGroupBy(alias + '.id')` per join), because each joined column is neither grouped nor aggregated. Hydrating an arbitrary subtree and collapsing to distinct roots are fundamentally incompatible there, regardless of how the columns are selected (the same applies to `relations.joinAndSelect: true`).

Pick one:

- **A per-relation fieldset**: `include=<relation>` combined with `fields[<relation>]=<columns>` (or a child schema declaring `fields.default`/`allowed`) narrows the include to a plain `leftJoin` selecting the requested columns plus the relation's primary key (all groupable). Use this when you only need a few columns of the relation under a grouped root; a bare `fields=<relation>.<column>` path without the include behaves the same, minus the automatic primary key.
- **Id-only hydration**: set `relations.hydrationMode: 'key'` to select only the relation's primary key, so the relation object is at least *defined* (id-only) and every selected join column is groupable. The subtree is not materialized; reach for this when a caller relies on the relation being present but does not need its columns.
- **A non-grouping pagination strategy**: a distinct-root subquery or a two-phase *ids-then-load* when you genuinely need the full include alongside pagination.

`include` remains the right tool when you are **not** grouping the root: the full subtree hydrates without conflict.

A field naming a relation itself (`fields: ['id', 'role']`, the entity metadata tells it from a column) reads like an include without a fieldset: the relation is join-and-selected whole, whatever else the fieldset picks of it (`role.name`), as in every other adapter. A relation above it (`role` for `fields: ['id', 'role.realm']`) is hydrated by its primary key, and a fieldset naming relations only (`fields: ['role']`) narrows the root to its primary key. With `relations.hydrationMode: 'key'` such a relation hydrates its primary key only, like any other.
:::

## Filters across to-many relations

A filter on a dotted path constrains the **parent** rows only. When a filter tree traverses a `OneToMany` / `ManyToMany` relation, the adapter renders the whole tree as one correlated `EXISTS` over the root entity (alias `<alias>_exists`, correlated on every primary key column) instead of joining the relation on your builder:

```text
GET /posts?filter[postTags.tagId]=7&include=postTags
```

returns the posts that have tag `7`, and each post's `postTags` holds **all** of its tags, not only the matching one. Without the include, no join reaches the builder at all, so a post with two matching tags is still one row and pagination counts posts. A root row matches when one related row satisfies the whole tree. With the default `relations.joinType: 'left'`, this keeps `not(...)` and `or(...)` across the relation in line with [`@rapiq/adapter-memory`](/packages/adapter-memory); with `joinType: 'inner'`, the subquery's inner join drops a root that has no related rows, so a negation or an `or(...)` branch that should keep such a root does not.

The joins the filter needs run inside the subquery with the same `relations` options; the `onJoin` hook receives the subquery's builder, so a tenant or authorization condition it adds applies there too, and `withDeleted()` carries over. A filter that traverses only to-one relations stays a plain join on your builder. Includes, sorts and fields still join their relations on the builder as before.

::: warning Behaviour change for `execute()`
A join already on your builder is not reused inside the subquery: the subquery builds its own join, as [grouped queries](#grouped-queries) already do. Before, a record read reused a join you added under the adapter's alias (for example `leftJoinAndSelect('post.postTags', alias, '<alias>.hidden = false')`), so that join's `ON` condition also scoped the filter. It no longer does. Set a relation scope, such as a tenant or authorization condition, through the `relations.onJoin` hook, which also runs inside the subquery, not through the `ON` condition of a pre-joined alias.
:::

## Dialect detection

The adapter resolves the SQL dialect from the attached query builder's connection type (`postgres`, `mysql`/`mariadb`, `sqlite`/`better-sqlite3`, `mssql`, `oracle`, …). Field escaping is delegated to the query builder itself; the [dialect preset](/packages/adapter-sql#dialects) supplies the rest. The `contains` / `startsWith` / `endsWith` operators render as `LIKE ... ESCAPE '!'` on every connection type; the preset's `regexp` callback serves the `regex` operator alone, so on regex-less dialects (SQLite, SQL Server) that one operator throws a typed `AdapterError`. When the connection type has no matching preset, the postgres preset is the documented last-resort default.

## Case folding & column types

[Case-insensitive string matching](/guide/filters#case-sensitivity) folds through `lower()` on case-sensitive dialects, for equality (`lower(col) = lower(:rapiq_1_0)`) and for the anchored operators (`lower(col) like lower(:rapiq_1_0) escape '!'`) alike; parameter names carry a per-application namespace so they cannot collide with caller-owned ones. The adapter resolves each filtered field against the entity metadata (relation paths included) and folds **only string-typed columns**: filtering an `int` column with an untyped wire string (`filter[age]=18`) renders a plain `=` instead of a `lower(...)` type error, and non-string columns never pay the folding cost. Unresolvable fields keep the folding default; opt fields out explicitly via `execute(query, { caseSensitive: [...] })`, which reaches the anchored operators too.

For anchored matching on a known non-string column, PostgreSQL adds a text cast: `contains('age', '1')` becomes `"user"."age"::text like :rapiq_1_0 escape '!'` and matches `18`, as it does in memory, SQLite and MySQL. Negated matching still includes nulls. String columns, including native `citext`, keep their existing comparison behavior; numeric equality stays uncast.

Which fold applies is per dialect, taken from the resolved preset's `caseFold` / `caseFoldLike`. On a `better-sqlite3` connection, `startsWith('first_name', 'Aston')` renders `"user"."first_name" like :rapiq_1_0 escape '!'` unfolded (SQLite's `LIKE` is already ASCII-case-insensitive) while `eq` still folds; on `mysql` neither folds (the `*_ci` collation does the work); on `postgres` both do.

## Date columns

The same entity metadata tells the adapter which columns are temporal, and a [date operand](/guide/filters#date-values) is bound in that column's own storage form: a UTC wall-clock literal for a zone-less `datetime`/`timestamp`, the ISO instant for a `timestamptz`, `YYYY-MM-DD` for a `date`. A calendar date filtering a `date` column is bound **verbatim**: converting it to an instant (UTC midnight) and back through local calendar parts would land on the previous day on any negative-offset host. Only an operand that carries a clock has to pick a day, and that one mirrors the column's `utc` option. A `Date` is deliberately never bound: the Postgres and MySQL drivers serialize one in the host's local zone, which a zone-less column then reads as local wall clock, shifting the window by the host's offset. A value that denotes no instant is refused with a typed `AdapterError` rather than handed to the driver.

## UUID columns

An equality or ordering operand on a `uuid` (or mssql `uniqueidentifier`) column must be a uuid. Every spelling Postgres accepts (any case, braced, hyphens after any group of four digits or none at all) is bound in the canonical lowercase hyphenated form Postgres outputs and TypeORM generates, so it matches on every dialect, including SQLite, whose text column compares case-sensitively. Anything else, including a number, is refused with an `AdapterError` carrying `ErrorCode.KEY_VALUE_INVALID` before the query runs. Without the check the dialects disagree: Postgres fails the whole query (`22P02`, invalid input syntax for type uuid), while SQLite and MySQL store the column as text and match nothing. `in`/`nin` lists are checked per member (`null` stays legal), and a `contains`/`startsWith`/`endsWith` pattern is not a uuid and passes through untouched.

## Field conditions {#field-visibility-gates}

A schema's `fields` [validate hook](/guide/schemas#condition-verdicts) may answer for a column with a condition, meaning *visible only on rows satisfying it*. The adapter cannot express that: a selection has to stay a bare `alias.property` for entity hydration, so the column is projected for **every** row and the condition has to be applied to the fetched entities.

The condition is compiled from the same AST the adapter walks, so the pass that applies it lives in [`@rapiq/adapter-memory`](/packages/adapter-memory), the package that evaluates conditions against plain objects (`redactFieldConditions`, in place). `findMany()` and `findManyAndCount()` apply it for you; after an `execute()` of your own, `complete()` of its output does:

```typescript
const output = new TypeormAdapter({ queryBuilder }).execute(query);

const entities = await queryBuilder.getMany();

await output.complete(entities);
```

A field condition never removes a row; it deletes the property from the entities that fail it, which stay instances of their classes. The adapter force-projects every column a condition reads, so the post-fetch pass always has its operands, even when the client requested a sparse fieldset that omits them. Until `complete` runs, such an operand is on the entities; `complete` and the runners remove a column, or a relation, selected only because a condition reads it, so they return what the fieldset selects. A column a key load requires as well stays for the pass and goes after it, and a relation a key resolver mounts a requested key onto stays. `hasFieldConditions(query)` (from `@rapiq/core`) tells a response path whether the rows carry anything to hide.

Skipping `complete` after your own fetch ships the value to the client on every row, so treat `execute()` as fail-open. Note that on this adapter a plain `return false` from the hook is weaker than a condition for *included* relations: an include is fully hydrated, so a boolean denial removes the field from the query while the column still arrives on the entity, with nothing left for the post-fetch pass to act on. A condition stays on the field, and the pass strips the value wherever the row came from.

## Embedded columns

Dotted field paths resolve against the entity metadata segment by segment: only real relations join. A path into an [embedded entity](https://typeorm.io/docs/entity/embedded-entities/) (`@Column(() => Profile)`), e.g. `profile.firstName`, is dotted without anything to join: it renders against its parent alias with the embedded column's database name (`"user"."profileFirstname"`) instead of producing a bogus `LEFT JOIN`. This applies uniformly to filters, sorts and field selection, and composes with relations: `role.profile.firstName` joins only `role` and resolves the embedded remainder against that join's alias.

## Key resolvers {#key-value-table-fields}

Some entities keep part of their properties in a side table of `(name, value)` rows: a user's `locale` stored as a row of a `user_settings` table, or operator-defined `attributes` stored as rows of `user_attributes`. A [key resolver](/guide/key-resolvers) serves those keys as ordinary keys of the parent's schema, so a client can select and filter them like columns: flat names listed in the schema (`locale`), or every key below a [wildcard](/guide/schemas#wildcards) entry (`'attributes.*'`). `keyTableResolver()` describes the side table once; register it under the schema of the entities its rows hang off and hand the map to the adapter:

```typescript
import { defineKeyResolvers, eq } from '@rapiq/core';
import { TypeormAdapter, keyTableResolver } from '@rapiq/adapter-typeorm';

const keyResolvers = defineKeyResolvers({
    user: [
        keyTableResolver({
            target: UserSetting,              // entity of the side table
            foreignKey: 'userId',             // column property naming the user
            keys: ['locale', 'colorMode'],    // flat names
            condition: eq('kind', 'ui'),      // condition every row satisfies
        }),
        keyTableResolver({
            target: UserAttribute,
            foreignKey: 'userId',
            prefix: 'attributes',             // every key below attributes.*
        }),
    ],
});

const queryBuilder = dataSource.getRepository(User).createQueryBuilder('user');

// the schema of the root records, and the registry of their relations
const adapter = new TypeormAdapter({ queryBuilder, schema: 'user', registry, keyResolvers });

// loads and mounts the served keys of the page
const [entities, total] = await adapter.findManyAndCount(query);
```

After an `execute()` of your own, `complete(entities)` of its output does the loading.

| Option | Meaning |
|---|---|
| `target` | The entity of the side table. |
| `keys` / `prefix` | Exactly one: the flat names served (a requested name without a row mounts `null`; each one undotted free-form key), or the wildcard prefix whose keys are served as a map (`attributes: { department: 'sales' }`, dots kept in a key: `attributes.app.theme` is the key `app.theme`; a key without a row is absent, a parent without rows gets `{}`). Anything else is refused when the resolver is created (`key-value:key`, `key-value:prefix`). |
| `foreignKey`, `keyColumn`, `valueColumn` | Property names of `target`: the column naming the record a row hangs off, the stored name (default `name`) and the stored value (default `value`). `foreignKey` must be a column property: a relation (a `@ManyToOne` without its own foreign key `@Column`) is refused with `featureUnsupported('key-value:relation-foreign-key')`, since the loads read the foreign key off each row. A `keyColumn` naming a relation is refused with `featureUnsupported('key-value:relation-key-column')` for the same reason, and a dotted (embedded) `foreignKey`, `keyColumn` or `valueColumn` with `featureUnsupported('key-value:embedded-column')`. |
| `filterColumn` | Property name of `target` a filter compares an operand with; default `valueColumn`. Loads, and the null check of a filter, keep reading `valueColumn`, so it can be a column derived from the value (a hash an index serves) that `encode` matches. A row whose value is null never matches an operand, whatever its filter column holds. |
| `reference` | Property of the records the foreign key refers to. Defaults to the single primary column of their entity (a composite primary key needs it: `key-value:composite-key`). |
| `condition` | A rapiq condition every row of the table satisfies (`eq('kind', 'internal')`, `and(...)`, `inArray(...)`, `eq('deletedAt', null)`, ...), its fields property names of `target`. Rows outside it are invisible to rapiq. It renders through the same plan rules as a filter and always compares case-sensitively, whatever the execute's `caseSensitive`, so the side table's `(kind, name, fk)` key can serve the correlation; an `encode` result's `condition` does too. Only the comparison of the served value follows the [case policy](#case-folding-column-types). |
| `decode` | Turns a stored row into the value mounted on the entity; default the value column. The row carries the target's selected columns plus `foreignKey`, `keyColumn`, `valueColumn` and the fields of `condition`, even when one of those is declared `select: false`. |
| `encode` | Turns a filter operand into the `value` compared with `filterColumn` (the stored value, or the derived form a separate `filterColumn` holds, e.g. its hash), with an optional `condition` on the row for that operand, e.g. `eq('valueType', 'boolean')`, which qualifies that filter operand only and never restricts a load, unlike the resolver's `condition`; or a list of such forms for a value stored in several encodings: a row matching any of them matches the operand, inside the same `EXISTS`. Returning `undefined` or an empty list refuses the operand (`keyValueInvalid`). `fold: false` compares the operand without a case fold (a case-insensitive collation, the MySQL and MSSQL default, still compares case-insensitively); otherwise it folds when it was a string, unless the key is `caseSensitive`. Default: a string as it is, a finite number, a bigint or a boolean as its string form. A parser coerces a numeric-looking value (`filter[locale]=12345` arrives as the number `12345`), so compare the operand's text rather than refusing every non-string. |

The rows are served on every entity of the schema the resolver is registered under a query reaches: the root (`locale`) and each joined relation path whose entity has that schema, keyed `<relation path>.<name>` there (`user.locale` on a `user_role` root). An entity of single-table inheritance has a schema of its own: register the resolver under each schema whose entities it serves (`{ person: [settings], lead: [settings] }`). A target whose many-to-one relation joins on `foreignKey` names the entity of its rows: the entity at a key's path must be that entity, or inherit from it, else the key is refused when it is read (`featureUnsupported('key-value:schema')`, a registration under the wrong schema). A name two key tables of one schema serve is refused when the adapter is constructed with `featureUnsupported('key-value:overlap')`. A name the entity stores itself as a column or relation, or a prefix named like one (it would take over the keys of that relation: `realm.name` would read as the key `name`), is refused when the key is read, or when the entities are read without a fieldset, with `featureUnsupported('key-resolver:overlap')`. The one exception is a prefix named like the entity's relation to the resolver's own target (`User.attributes` holding the `UserAttribute` rows of `prefix: 'attributes'`): the prefix reads those rows as a map, and the relation is no longer joined.

### Selecting

A served key in `fields` is not part of the root `SELECT`. `complete(entities)` reads it afterwards with **one query per resolver and relation path** for the whole page (`foreignKey IN (ids)`, every id of the page bound in one list, so keep pages bounded with `pagination.maxLimit`: Oracle caps an `IN` list at 1000 items and mssql a statement at 2100 parameters) and mounts the decoded values on the entities. The loads run on the bound builder's connection, so they join the caller's transaction.

- Entities (the root, or an included relation) read without a fieldset load every name of `keys`.
- A fieldset loads only the names it requests; a fieldset of columns only loads none. A served name of a relation (`user.locale`) loads for that relation even without an include; a relation joined only for a filter loads nothing.
- A relation hydrated key-only (`relations.hydrationMode: 'key'`) is never read whole: it loads the names the fieldset requests (`fields=user.locale`), like a narrowed relation, and nothing for an include without a fieldset.
- Exclusions subtract from the keys a read returns.
- A whole-prefix read (`fields=attributes`) fetches every key below the prefix, and the mount takes every one but the excluded; a read without a fieldset never loads a prefix.

A load narrows only by the names a read requests (`name IN (...)`), and the mount takes only those exact names, so a case variant a case-insensitive collation returns as well (`DEPARTMENT` for `department`) stays unmounted. A whole-prefix read is never narrowed by its exclusions or its [name suffix condition](/guide/fields#wildcards): under a case-insensitive collation or `LIKE`, `NOT IN ('salary')` or `NOT LIKE 'app.%'` would drop a `SALARY` or `APP.secret` row that the exact, case-sensitive mount and post-fetch pass keep. `hydrate` subtracts the excluded names instead, and mounts every other row under its own name.

The runners load the keys for you, and `complete` does after your own root query has run; with no entities, or when nothing served was requested, the loads do nothing. They run one after the other, so a call holds one connection at a time. Await it before calling it again: a call while one is still running is refused with `featureUnsupported('key-load:overlap')`. If a selection needs a load's reference (or a column it requires) and the client did not select it, the adapter adds it for the loads and removes it from each entity again after every mount, also when a read or a mount fails and the call rejects. That includes a `select: false` such column under an alias-wide select, the builder's default one or the one an included relation without a fieldset is joined with, which TypeORM would otherwise leave out, and a column the same adapter added on an earlier `execute()` of the builder while that select entry is still on it. A column you select yourself stays on the entity: one an `onJoin` hook selects, or one you select again after an earlier `execute()` added it.

`complete` (and the runners) then run the post-fetch pass of the field conditions: it hides the values the field conditions hide and the keys the name suffix conditions hide, case-sensitively. It is the enforcement point for both: no load narrows by a name suffix condition.

Soft-deleted side-table rows count as absent unless the builder is `withDeleted` when `execute()` runs: the filters and the loads both read it then, so a later `withDeleted()` call changes neither.

::: warning Gate secrets, in fields and in filters
A request without a `fields` parameter selects the schema's `fields.default`, or the whole allow-list when there is none. The `validate` / `validateMany` hooks judge that expansion like a requested fieldset, so a hook that denies a served secret (a `clientSecret`, say) keeps it unloaded for every request. Without a hook, a secret listed in `fields.allowed` loads for any request that omits `fields`: declare a `fields.default` that leaves it out. Likewise, a served name allowed in `filters` can be probed by equality like any column, so keep a secret out of `filters.allowed`.
:::

### Custom resolvers

The [generic resolvers](/guide/key-resolvers#generic-resolvers) (`defineComputedKey()`, `defineRemoteKey()`) register next to the key tables, or on the schema itself (`defineSchema({ keyResolvers })`, passed through by `defineSchemaWithEntity()`); a remote key reads by `id` unless it names a `reference` (an entity with another primary key names it). The condition a key answers may not cross a one-to-many or many-to-many relation (`filters:key-resolver-condition`). A [custom resolver](/guide/key-resolvers#the-low-level-seam) implements `TypeormKeyResolver` (with `TypeormKeyContext`, `TypeormKeyLoad` and `TypeormKeyLoaded`; the fragment is `SqlKeyFragment` of `@rapiq/adapter-sql`; `condition` answers a condition on the key's entity instead): a load reads its rows with `fetch(referenceIds)` for the references of its entities (a query, a remote service; the rows or a Promise of them, never called without references) or reads none, and names the columns its mount reads in `requires`, which a narrowed select gains like a reference and loses again after each mount. `hydrate` runs the loads one after the other, each reading for the references its entities carry once the earlier loads mounted. When the fieldset narrows a level to keys whose loads select no column of it, the select gains the primary key of its entity (also joining a relation named only by such a key), dropped after the loads. A resolver with neither `condition` nor `filter` serves keys no filter reads (`filters:key-resolver`, a 400). A resolver claiming a column or relation of the entity of its records is refused when the key is read (`key-resolver:overlap`).

### Filtering

A filter on a served key renders as a correlated `EXISTS` over the side table, correlated on the root or on the alias of the relation path, so the root rows are never fanned out and `getManyAndCount` keeps counting parents. Supported operators are `eq`, `ne`, `in`, `nin`, `null` and `not-null`, and `not()` is the exact complement. `null` matches a parent without the row and a parent whose row holds a NULL value, the value `hydrate` mounts for it. Every other operator is refused with `AdapterError` (`operatorUnsupported`). Case folding follows the usual [case policy](#case-folding-column-types), so a folded comparison needs a text filter column (by default the value column); a numeric operand, a `caseSensitive` key and an operand `encode` returns with `fold: false` compare without a fold. A soft-deleted side-table row counts as absent, and a `target` that is a single-table-inheritance child entity only sees the rows of its own discriminator values, in the filters exactly as in `hydrate`.

### What is refused

| Request | Result |
|---|---|
| Sort on a served key | `featureUnsupported('sorts:key-resolver')`, with an issue trace (a 400) |
| A key below a column, such as a JSON map column (`fields=prefs.theme`, also in a filter or a sort) | `featureUnsupported('fields:map-key')` / `filters:map-key` / `sorts:map-key`, with an issue trace (a 400): read the column whole (`fields=prefs`) or serve its keys through a resolver |
| A served key in `groups` or `aggregates` | `featureUnsupported('groups:key-resolver')` / `featureUnsupported('aggregates:key-resolver')`, with an issue trace (a 400) |
| A [field condition](#field-visibility-gates) reading a served key as an operand, whether or not that key is selected too | `featureUnsupported('fields:condition-key-resolver')`, without an issue trace (a 500: the condition is the server's own) |
| An include naming a served key, of the root or below a relation (`include=attributes`, `user.attributes`; a prefix being no relation; read it with `fields=+attributes`) | `featureUnsupported('relations:key-resolver')`, with an issue trace (a 400) |
| A served key inside an `elemMatch` interior | `featureUnsupported('filters:key-resolver-elem-match')`, with an issue trace (a 400) |
| A filter on a served prefix itself (`filter[attributes]=x`, the whole map being no single row) | `featureUnsupported('filters:key-resolver-prefix')`, with an issue trace (a 400) |
| A served filter under `filters.indexed` | in anchor mode (`true`), refused (`keyCombinationNotIndexed`) only when no conjunct of its AND group anchors it: an indexed column next to it (`realm_id`) anchors the group, and so does an index entry of the served key itself (the key, or the wildcard entry of its prefix; see [served keys in indexes](#served-keys-in-indexes)). In cover mode (`'cover'`), an AND group mixing it with a column is always refused, since no single index spans the entity and the side table; a served key alone is covered by its own entry |
| An operator outside the table above, or an array operator on a prefix | `operatorUnsupported` |

### A served prefix is no relation {#key-value-relations}

A prefix is read whole through the fieldset, never through an include: `fields=+attributes` adds the map to the default projection, `fields=attributes` reads it alone. `include=attributes` is refused by the parsers when the schema declares `'attributes.*'`, and by the adapter otherwise (`relations:key-resolver`, with an issue trace at the include, a 400; see above). That holds when `User.attributes` is a real `@OneToMany` to the rows too: the prefix reads those rows as a map, and the relation is no longer joined. The former `relations.keyValue` declaration is gone; see the [migration note](/guide/relations#key-value-relations).

### Limits

- A load sends the ids of all given entities in one `IN` list. That suits a paginated read; an unpaginated read on a driver with a bind-parameter limit (mssql allows 2100) should paginate.
- A write to the side table must invalidate the parent in a [result cache](/packages/cache#key-value-tables); `@rapiq/cache` handles it when told about the table.

## Deriving schemas from entities

Instead of hand-maintaining a [`Schema`](/guide/schemas) per resource, derive it from the TypeORM entity metadata. `defineSchemaRegistryWithDataSource` walks all entities of a data source and returns a populated `SchemaRegistry`: one schema per entity, cross-linked automatically:

```typescript
import { defineSchemaRegistryWithDataSource } from '@rapiq/adapter-typeorm';

const registry = defineSchemaRegistryWithDataSource(dataSource, {
    schemas: {
        user: {
            filters: { allowed: 'inherit' },
            sorts: { allowed: 'inherit' },
        },
    },
});
```

Every schema gets its **structure** derived unconditionally: the schema name (lower-camel entity name, `RoleDetail` → `roleDetail`), the allowed relations, and the `schemaMapping` linking each relation to its target entity's schema, so nested paths like `role.detail` resolve across the registry without any manual wiring.

Column-based **allow-lists** are opt-in per parameter: `allowed: 'inherit'` expands to the entity's column property paths. Hidden columns (`select: false`) and virtual join columns are always excluded; explicitly declared FK columns (e.g. `realmId`) are included. Any explicit option wins over its derived counterpart:

```typescript
import { defineSchemaWithEntity } from '@rapiq/adapter-typeorm';

const schema = defineSchemaWithEntity(User, dataSource, {
    strict: true,
    fields: { allowed: 'inherit' },
    filters: { allowed: ['id', 'name'] },   // explicit list, nothing derived
    sorts: { default: { id: 'DESC' } },
});
```

`defineSchemaWithEntity` also accepts an `EntityMetadata` directly (`defineSchemaWithEntity(dataSource.getMetadata(User))`), and the registry's `schemas` options can be keyed by entity class via a `Map` instead of the derived name. An options key that matches no entity throws, so entity renames fail loudly.

To mix hand-written and derived schemas, pass an existing registry: entities whose derived name is already registered are skipped, so the hand-written schema stays authoritative and derivation fills in the rest:

```typescript
const registry = new SchemaRegistry();
registry.add(userSchema);   // curated by hand

defineSchemaRegistryWithDataSource(dataSource, { registry });
```

Passing `schemas` options for a skipped (already registered) name throws; options that would be silently ignored are treated as a mistake.

Derivation never sets [`strict`](/guide/schemas#strict-mode): combined with `strict: true`, a derived `allowed: 'inherit'` opens **every** (non-hidden) column to clients, so opt sensitive resources into explicit lists instead.

::: tip
The data source only needs built metadata, not an open connection; deriving schemas at startup before `dataSource.initialize()` completes is fine as long as the metadata was built.
:::

## Field types {#field-types}

A schema's [`types`](/guide/schemas#field-types) map types the filter values of its fields. `types: 'inherit'` on `defineSchemaWithEntity()` and `defineSchemaRegistryWithDataSource()` derives the map from the column metadata:

| Column type | Field type |
|---|---|
| `varchar`, `text`, `char` family, `citext`; a `String` property | `string` |
| integer family (`int`, `smallint`, `tinyint`, ...) except `bigint` | `integer` |
| `bigint`, `int8`, `int64`, signed or unsigned (`unsigned: true`, `unsigned big int`) | `bigint` (on an unsigned column, a value above 2^63 - 1 is refused with a 400 rather than rounded) |
| `float`, `double`, `real` | `number` |
| `boolean`, `bool` | `boolean` |
| `datetime`, `timestamp` family (with or without a time zone); a `Date` property | `date` |
| `date` | `{ type: 'string', format: 'date' }` |
| `uuid`, `uniqueidentifier` | `{ type: 'string', format: 'uuid' }` |
| `json`, `jsonb`, `simple-json` | `json` |
| `enum`, `simple-enum` | `{ type: 'string', enum: [...values] }` (`integer` or `number` for numeric members) |

`decimal`/`numeric`, time-only and array columns and an enum of mixed string and number members are omitted and behave as untyped; so do hidden (`select: false`) and virtual join columns. Derivation is never implicit, and an explicit `types` map is used as given (no merge with derived types), like `allowed: 'inherit'`. A `filters.arrays` entry keeps only a `json` type.

An equality, ordering or membership operand on a json column (`json`, `jsonb`, `simple-json`) binds as its JSON text, typed or not: `filter[data]=hello` matches the document `"hello"` (postgres used to refuse the bare text as malformed JSON), `7` the number and `true` the boolean, while the untyped operand `"hello"` (the text with its quotes) matches no document. A `BigInt` binds as its digits, and an operand JSON cannot write (a non-finite number) is refused as an invalid value (`KEY_VALUE_INVALID`). Mysql's native `json` column reads a bare scalar as JSON itself, so an operand binds there as given (a non-finite number is refused there too); MariaDB's `json` is text (typeorm's `type: 'mariadb'` connection), so it binds the JSON text like `simple-json`. A native array of documents (`jsonb[]`) binds as the array it is. Postgres has no equality or ordering for a plain `json` column: such a filter on one is refused before the query runs (`featureUnsupported('filters:comparison')`, a 400 with an issue trace at the key; a null check still works), so declare `jsonb` to filter one.

`assertSchemaMatchesEntity` also checks the declared `types`: a type must **narrow** its column's type, so `integer` on a `number` or a `bigint` column, `{ type: 'string', format: 'uuid' }` or an enum on a `string` column, `{ type: 'string', format: 'date-time' }` on a timestamp column, `{ type: 'string', format: 'date' }` on a timestamp or a `date` column and `json` on a string-typed `arrays` column pass, while `string` on an `integer` column or `date` on a `varchar` column throws a `SchemaError` (`SCHEMA_FIELD_TYPE_MISMATCH`) listing every mismatch at once in its `mismatches`. A bare calendar date on a `date` column binds as that day, whatever the host's time zone. A timestamp string operand (a `{ type: 'string', format: 'date-time' }` value, or untyped text) keeps its digits past milliseconds, so `2024-01-02T03:04:05.123456Z` on a `timestamp(6)`, `timestamptz` or `datetime(6)` column matches only the row with those microseconds; a `Date` operand (the `date` type) holds milliseconds only. A column with no derived type accepts any declaration.

## Validating schemas against entities

Hand-written schemas drift silently: a renamed column leaves a dead key in an allow-list that either never matches again or surfaces as a runtime adapter error on first client use. `assertSchemaMatchesEntity` checks every key a schema references against the entity metadata; call it at boot so drift fails the deploy, not a request:

```typescript
import { assertSchemaMatchesEntity } from '@rapiq/adapter-typeorm';

assertSchemaMatchesEntity(userSchema, User, dataSource);
// or, mirroring defineSchemaWithEntity, with metadata directly:
assertSchemaMatchesEntity(userSchema, dataSource.getMetadata(User));
```

Validated keys: `fields.default` and `fields.allowed`, `filters.allowed` and the leaf fields of a `filters.default` condition tree, `sorts.allowed` and the keys of `sorts.default`, the keys of every `indexes` sequence, and `relations.allowed`. The rules:

- Plain keys must be column property paths, embedded paths like `profile.firstName` included.
- Dotted keys that aren't a column path must be headed by a relation. Only the head is checked; the remainder belongs to the related entity, so validate that schema against its own entity.
- `relations.allowed` keys must be relation property names (dotted keys headed by a relation).
- `filters.arrays` entries must be column property names, not relations: an entry that is a relation or no column at all is reported as `<schema>.filters.arrays:<name>`.

On a mismatch the helper throws a `SchemaEntityMismatchError` (code `schemaEntityMismatch`, a `SchemaError` subclass) that collects **every** offending key rather than stopping at the first, and exposes `schema`, `entity` and `keys` as properties:

```typescript
import { SchemaEntityMismatchError } from '@rapiq/adapter-typeorm';

try {
    assertSchemaMatchesEntity(userSchema, User, dataSource);
} catch (e) {
    if (e instanceof SchemaEntityMismatchError) {
        console.error(e.schema, e.entity, e.keys); // 'user', 'User', ['renamedAway']
    }
    throw e;
}
```

Schemas produced by `defineSchemaWithEntity` don't need this: their structure comes from the metadata in the first place. The helper targets curated, hand-written schemas kept next to derived ones.

### Served keys {#key-value-tables}

A schema that exposes served names lists them in `allowed` (or a wildcard entry such as `'attributes.*'`), and none of them is a column. Pass the same map so the keys registered under the schema's name are accepted and checked against the entity:

```typescript
assertSchemaMatchesEntity(userSchema, User, dataSource, {
    keyResolvers,
});
```

Only the resolvers the schema declares and those registered under its name are considered, the names each serves (`keyMount`) and the entity checks of a key table; other resolvers are not inspected. Served names are accepted as `fields` and `filters` keys; sorting by one is a mismatch. A wildcard entry must name a map column of the entity (`json`, `jsonb`, `simple-json` or `hstore`; `'id.*'` over a numeric `id` is reported) or the `prefix` of a resolver, and a `prefix` the schema admits by no wildcard entry, or that names a column of the entity (the map would replace it), is reported as `<TargetName>.mount:<prefix>`. A problem with a resolver is reported on the same `SchemaEntityMismatchError` as `<TargetName>.<property>` (for example a `foreignKey` the target lacks, one that is a relation rather than a column property, or a dotted `foreignKey`, `keyColumn` or `valueColumn`), or `<EntityName>.<reference>` for the reference (`<EntityName>.reference` when it sits inside an embedded, which the adapter refuses). A served name is a single segment: a `keys` entry containing a dot is refused when the resolver is created.

A served prefix is no relation: `relations.allowed` and `relations.default` entries must be entity relations. Keys of a prefix in `sorts` are mismatches, and so are served keys in `indexes` unless they are verified as [served keys in indexes](#served-keys-in-indexes).

### Declared indexes

An [`indexes`](/guide/schemas#indexes) declaration is a promise rapiq trusts: it never inspects the database, it just enforces the combinations an `indexed` filters or sorts policy allows. Drift turns that promise into a lie, so `assertSchemaMatchesEntity` verifies each declared sequence on top of the key rules: it must be a **leftmost prefix** of the entity's primary key, of a unique constraint, or of an index. Prefix rather than equality, since a real `(realm_id, email)` index also serves a declared `['realm_id']`:

```typescript
const userSchema = defineSchema<User>({
    name: 'user',
    indexes: [['realm_id', 'email'], ['realm_id']], // both backed by @Index(['realm_id', 'email'])
    filters: { allowed: ['realm_id', 'email'], indexed: true },
});
```

Both `@Unique` constraints and `@Index` declarations count, whichever list the driver keeps them in (the mysql family stores unique constraints as unique indexes). Keys of a declared sequence are checked like any other column key first, so a renamed column surfaces as a `SchemaEntityMismatchError`; a sequence of live columns that no real index leads throws a `SchemaEntityIndexMismatchError` (code `schemaEntityIndexMismatch`) carrying `schema`, `entity` and every offending `indexes` sequence:

```typescript
import { SchemaEntityIndexMismatchError } from '@rapiq/adapter-typeorm';

try {
    assertSchemaMatchesEntity(userSchema, User, dataSource);
} catch (e) {
    if (e instanceof SchemaEntityIndexMismatchError) {
        console.error(e.indexes); // [['email', 'realm_id']]
    }
    throw e;
}
```

A schema without an `indexes` declaration skips the check entirely.

#### Served keys in indexes {#served-keys-in-indexes}

A key a key table resolver serves (`locale`, or `attributes.locale` below a served prefix), or the wildcard entry of a served prefix (`attributes.*`), may be an index entry of its own: a filter on it renders as a correlated `EXISTS` on the side table, which an index of the side table backs. Such an entry holds that key alone (no index spans the entity and its side table), and with `keyResolvers` passed, `assertSchemaMatchesEntity` verifies it against the resolver's `target`: an index, a unique constraint or the primary key must lead with the `keyColumn`, the `filterColumn` (by default the `valueColumn`) and every column the resolver's `condition` reads (`kind` for `eq('kind', 'setting')` and for `ne('kind', 'system')` alike), in any order, each at least once. A partial index (`@Index(..., { where })`) does not count, since its predicate need not hold for the resolver's rows. An index on `(name, foreignKey)` does not count: a filter on a value alone gives the database no record to start from, so it would still read one row per record.

```typescript
@Index(['kind', 'name', 'value'])
@Entity()
class UserSetting { /* kind, name, value, userId */ }

const userSchema = defineSchema({
    name: 'user',
    indexes: [['realm_id'], ['locale'], ['attributes.*']],
    filters: { allowed: ['realm_id', 'locale', 'attributes.*'], indexed: true },
});

assertSchemaMatchesEntity(userSchema, User, dataSource, {
    keyResolvers: defineKeyResolvers({
        user: [
            keyTableResolver({ target: UserSetting, foreignKey: 'userId', condition: eq('kind', 'setting'), keys: ['locale'] }),
            keyTableResolver({ target: UserSetting, foreignKey: 'userId', condition: eq('kind', 'attribute'), prefix: 'attributes' }),
        ],
    }),
});
```

An entry naming a served key next to another key, or one whose side table lacks such an index, throws `SchemaEntityIndexMismatchError`; without `keyResolvers`, or for a key a generic resolver (`defineComputedKey()`, `defineRemoteKey()`) serves, the key is a mismatch (`SchemaEntityMismatchError`), since nothing backs it.

## Grouped queries {#grouped-queries}

`execute()`, and with it `findMany()` and `findManyAndCount()`, refuses a query carrying [groups or aggregates](/guide/grouping) (`AdapterError`, `featureUnsupported('groups')`). `executeGrouped(query)` writes the grouped read into the bound builder and returns the pagination plus a `normalize` function for the raw rows:

```typescript
const queryBuilder = dataSource.getRepository(Event).createQueryBuilder('event');
const adapter = new TypeormAdapter({ queryBuilder });

const { pagination, normalize } = adapter.executeGrouped(query);
const rows = normalize(await queryBuilder.getRawMany());
// [{ createdAt: '2026-09-22T00:00:00.000Z', scope: 'auth', count: 3 }, ...]
```

- The bucket SQL comes from the [resolved dialect](#dialect-detection), and the column kind from the entity metadata: a `timestamptz` column is bucketed as an instant, a `date` or zone-less `datetime` / `timestamp` column as stored (UTC wall clock). A bucket on a column that is not temporal is refused (`groups:bucket-type`), and so is a `sum` on a column whose type is not numeric (`aggregates:sum-type`: an integer, decimal or float type, or a `number`-typed property, is numeric; an array column is not, nor `money`, which PostgreSQL sums to formatted text). A MySQL `TIMESTAMP` column needs the session `time_zone` at `'+00:00'`, and SQLite expects text dates (what TypeORM writes), see [Buckets are UTC](/guide/grouping#buckets).
- Included relations are not joined. A relation a filter traverses is joined and never selected. Joins run before the select list and the `GROUP BY` are rebuilt, so a `GROUP BY` an `onJoin` hook adds is dropped and cannot change the grain.
- Filters that traverse a `OneToMany` / `ManyToMany` relation are rendered as a correlated `EXISTS` over the root entity (alias `<alias>_exists`, correlated on every primary key column) instead of joins on the builder, so a record counts once however many related rows match, as in `@rapiq/adapter-memory` and a record read. The joins these filters need run inside the subquery with the same `relations` options, and the `onJoin` hook receives the subquery's builder, so a condition it adds applies there; a builder that shows soft-deleted rows (`withDeleted()`) shows them there too. A join already on your builder is not reused inside the subquery: give a relation its condition through `onJoin`, not through a join of your own under the adapter's alias.
- Aggregates over a to-many join that is on the builder already would count join rows, so a `OneToMany` / `ManyToMany` join you added yourself, or one an `onJoin` hook adds for a to-one filter join, refuses the query (`aggregates:fan-out`).
- A builder that already carries a `GROUP BY` is refused (`groups:builder`) before anything is changed. That includes a builder a previous `executeGrouped` call with groups has already written to: build a fresh builder per call.
- Pagination is applied with `limit` / `offset`, never `take` / `skip`. A `take`, `skip`, `limit` or `offset` already set on the builder is cleared, so only the query's pagination applies. There is no group total: `rows.length === limit` means the series may be truncated.
- `normalize` keeps only the output keys and turns `count` and `sum` into numbers (see [Numbers](/guide/grouping#numbers)). The position of the `null` group differs by engine: PostgreSQL sorts it last ascending, MySQL and SQLite first.

## Applying a single parameter

A `Query` with only some parameters set applies just those: the rest are empty and become no-ops. To apply, say, only the filters of a parsed query:

```typescript
import { Query } from '@rapiq/core';

const adapter = new TypeormAdapter({ queryBuilder });
adapter.execute(new Query({ filters: query.filters }));
```

For lower-level control, each per-parameter sub-adapter (`adapter.filters`, `adapter.fields`, `adapter.sorts`, `adapter.pagination`, `adapter.relations`) pairs with the matching `@rapiq/adapter-sql` visitor (`FiltersVisitor`, `FieldsVisitor`, `SortsVisitor`, `PaginationVisitor`, `RelationsVisitor`) and applies via its own `execute()`; the query builder is already bound from the adapter's construction.

## End-to-end example

The complete Express endpoint (schemas, decoding, error handling, response `meta`) lives in the [Express & TypeORM recipe](/guide/recipes/express-typeorm).

::: info Migrating from typeorm-extension
`applyQuery` used `leftJoinAndSelect` and returned the parsed pagination; `joinType: 'left'` (the default) and the `execute(query)` return value mirror that contract. See the [migration guide](/guide/migration-typeorm-extension).
:::
