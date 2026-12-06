# Key Resolvers

A schema declares which keys a client may request; where a key is stored is the adapter's business. Most keys are columns of the record. Some are not: a user's `locale` stored as a row of a `user_settings` table, or every key below a [wildcard](/guide/schemas#wildcards) such as `attributes.*` stored as `(name, value)` rows. A **key resolver** is the seam through which an adapter serves such keys: you pass a list of them to the adapter as its `keyResolvers` option, built by the adapter's own factories for the storage it can read.

## The contract

`@rapiq/core` defines the contract; it knows nothing about rows or tables.

```typescript
import type { ConditionPlan, ICondition, MaybeAsync, ObjectLiteral } from '@rapiq/core';

type ScopedKey = {
    scope: string, // '' = root, 'user', 'role.users'
    name: string,
    excluded?: boolean,
    // which keys below the prefix a whole-prefix read returns
    nameSuffixCondition?: ICondition,
};

type ToScopedKeysOptions = {
    isRelationPath?: (path: string) => boolean,
};

type ResolveKeyOptions<CONTEXT = unknown> = ToScopedKeysOptions & {
    context: CONTEXT,
};

type KeyLoadRequest = {
    keys: ScopedKey[], // the claimed keys of the fieldset, included and excluded
    scopes: string[],  // the scopes the read returns without a fieldset
};

interface IKeyResolver<CONTEXT = unknown, FRAGMENT = unknown, LOAD = unknown, LOADED = unknown> {
    // is this key mine? false: the adapter treats it as a column
    has(key: ScopedKey, context: CONTEXT): boolean;
    // a filter leaf on a claimed key: the backend fragment; without it
    // the keys are not filterable (a filter on one is a 400)
    filter?(key: ScopedKey, condition: ConditionPlan, context: CONTEXT): FRAGMENT;
    // describe the batched loads a record read needs; no rows are fetched here
    planLoads(request: KeyLoadRequest, context: CONTEXT): LOAD;
    // write what one load read onto the records of its scope
    mount(entities: ObjectLiteral[], loaded: LOADED): MaybeAsync<void>;
    // optional: check the declaration once, when the adapter is constructed
    validate?(resolvers: readonly IKeyResolver<CONTEXT>[], context: CONTEXT): void;
}
```

Each backend fixes the generics once: the context it renders in, the fragment a filter leaf becomes, the loads a record read runs and what it hands to `mount` for one of them. The context reaches `has` too, so a resolver can tell which records a scope addresses (the entity a relation path of the query reaches, say).

`ScopedKey` also carries the optional fieldset information a load needs: `excluded` and `nameSuffixCondition`. Key resolution and filtering use only `scope` and `name`.

Core exports `KeyClaim<RESOLVER>` to pair a requested key with its responsible resolver: `{ key: ScopedKey, resolver }`. Every adapter uses this shared type.

`resolveKey()` takes `ResolveKeyOptions`: the shared relation-path options (`ToScopedKeysOptions.isRelationPath`) plus the resolver's `context`.

A `ScopedKey` reads a query key in the records it belongs to: `user.locale` is `{ scope: 'user', name: 'locale' }` when `user` is a relation of the root, `attributes.app.theme` is `{ scope: '', name: 'attributes.app.theme' }`. The adapter splits a key by the relation paths it knows, longest first, never at its last dot alone, and asks its resolvers about each reading in turn (`resolveKey()`); two resolvers claiming one reading are a configuration fault (`featureUnsupported('key-resolver:overlap')`). A resolver that can tell such a fault from its declaration alone implements `validate`, which the adapter runs once when it is constructed, so the fault surfaces at boot rather than on the first request reading the key.

A claimed key is only known once loaded, after the record was read, so it is refused for a sort, a group and an aggregate (`assertKeyUsage()`: `featureUnsupported('sorts:key-resolver')`, `groups:key-resolver`, `aggregates:key-resolver`). A key is no relation either: an include naming one (`include=attributes` for a prefix resolver) is refused with `relations:key-resolver`, and a prefix is read whole through the fieldset (`fields=+attributes` next to the default projection, `fields=attributes` alone; see the [migration note](/guide/relations#key-value-relations)). The parsers refuse an include of a wildcard prefix the schema declares before it reaches an adapter. A field's [condition](/guide/fields#row-scoped-fields), which hides the field's value on some rows, is refused only when one of its operands reads a claimed key (`fields:condition-key-resolver`). An operand is a key of the records the field is read from, so only a claim in their scope or a relation below it counts: a resolver serving the root key `user.locale` does not refuse a condition of `user.email` reading `locale`. An operand `ITSELF` addresses the record itself and is fine, and an excluded field's condition never runs. The refusal of a sort, a group, an aggregate or an include carries an issue trace at the key the request named, so it is answered with a 400 like a parse failure (see [errors](/guide/errors#mapping-to-http-responses)). The condition's refusal carries none: the condition is the server's own, attached by a fields hook, so the refusal is a server configuration fault (a 500).

## Writing a custom resolver

The factories below serve `(name, value)` rows. Any other source is a resolver you write against the adapter's seam types, all exported from the adapter itself (`MemoryKeyResolver`, `SqlKeyResolver`, `TypeormKeyResolver`, `PrismaKeyResolver`, `DrizzleKeyResolver`, each with its `*KeyContext`, `*KeyLoad` and `*KeyLoaded`, and a `*KeyFragment` except on typeorm, which renders the `SqlKeyFragment` of `@rapiq/adapter-sql`). `planLoads` answers the loads of a read; a load mounts onto the records of its `scope` and may carry:

| Load member | Meaning |
|---|---|
| a read | `fetch(referenceIds)` on every adapter (the rows, or a Promise of them; never called without references); on sql also `build(referenceIds)` (a statement the caller runs), on prisma and drizzle also a `relation` (with `args`) selected with the records, whose rows reach the mount with `recordOf(row)`, never next to a `fetch` (`key-load:read`). A load without one reads no rows and mounts with none. |
| `reference` | The property of the records the rows of the read point at (`id`), or several (`['lat', 'lon']`): the read runs for the distinct values of one, or for one object per distinct combination of several (`{ lat, lon }`; a combination holding `null` references nothing). Values are compared by type and value: `1` and `'1'` are two references, two equal dates, binaries or bigints one, the first met; a value that is none of a string, a number, a bigint, a boolean, a date or a binary (a relation object, a JSON value) is refused with `key-load:reference`, and `referenceOf(record)` hands the mount the reference of a record, for several columns the very object the read received. A list of one column (`['id']`) is that column: plain values, no objects. A load reading through `fetch` or `build` names it (one without it is refused with `key-load:reference` when the read is planned); one reading none leaves it out. A read whose fieldset narrows the scope selects its columns and drops them from the records again after the loads, unless the fieldset picked them itself. |
| `requires` | Columns of the records the `mount` reads (`email` for a computed `contact`). A read whose fieldset narrows the scope selects them too and drops them from the records again after the loads, unless the fieldset picked them itself. Memory records keep every property, so it has no effect there. |

A `reference` or `requires` column is a property of the records of the load's scope, named plainly. A dotted path, or a name with an escaped dot (`a\.b`, the one property `a.b`), is accepted only where the adapter selects and strips it: on typeorm a column of an embedded (`identity.id`), on memory any path or name. Elsewhere (sql, prisma and drizzle select a column by its plain name), and for a column of a relation (`realm.id`) or an escaped dot on typeorm, the load is refused when the read is planned, with `key-load:reference` or `key-load:requires` (a 500: the resolver's fault); correlate on the relation's foreign key (`realm_id`) instead. A reference of several columns keys its objects by the names as written, so an embedded one answers `{ 'identity.id': 'b1', label: 'one' }`.

A **computed key** (`contact` as `mailto:<email>`) reads no rows: its load names the columns it derives from, and the mount computes. A filter on it renders the backend fragment of an equality on that column, through the context (`filters.buildField`, `buildParamsPlaceholders` and `caseFold` on sql and typeorm, `buildMode` on prisma, `buildEquality` on drizzle, a predicate over the record on memory). The plan of a leaf says which comparison to render: its `kind` and `op`, `negated` for `ne`, `nin` and a `not()` around them, `caseFold` for the case policy:

```typescript
import type { ConditionPlan, KeyLoadRequest, ObjectLiteral, ScopedKey } from '@rapiq/core';
import { AdapterError } from '@rapiq/core';
import type { SqlKeyContext, SqlKeyFragment, SqlKeyLoad, SqlKeyResolver } from '@rapiq/adapter-sql';

// the email a `mailto:<email>` operand names, undefined for any other
function readEmail(value: unknown, caseFold: boolean) : string | undefined {
    const text = typeof value === 'string' ? value : '';
    const head = text.substring(0, 'mailto:'.length);

    return (caseFold ? head.toLowerCase() : head) === 'mailto:' ?
        text.substring(head.length) :
        undefined;
}

const contact : SqlKeyResolver = {
    has: (key: ScopedKey) => key.scope === '' && key.name === 'contact',
    filter: (key: ScopedKey, plan: ConditionPlan, { filters }: SqlKeyContext) : SqlKeyFragment => {
        // eq and ne with null arrive as a `null-check` plan: a computed
        // contact is never null
        if (plan.kind === 'null-check') {
            return [plan.negated ? '1 = 1' : '1 = 0', []];
        }

        // eq and ne arrive as a `compare` plan, in and nin as `one-of`;
        // `negated` marks ne, nin and a not() around them
        let values : unknown[];

        if (plan.kind === 'compare' && plan.op === 'eq') {
            values = [plan.value];
        } else if (plan.kind === 'one-of') {
            values = plan.values;
        } else {
            throw AdapterError.operatorUnsupported(plan.kind === 'compare' ? plan.op : plan.kind, key.name);
        }

        const emails = values
            .map((value) => readEmail(value, plan.caseFold))
            .filter((email) => typeof email !== 'undefined');
        const fold = (input: string) => (plan.caseFold ? filters.caseFold(input) : input);

        // no `mailto:` operand: the leaf matches no record
        const sql = emails.length > 0 ?
            `${fold(filters.buildField('email'))} in (${filters.buildParamsPlaceholders(emails).map(fold).join(', ')})` :
            '1 = 0';

        // `email` is never null, so not() is the exact complement
        return [plan.negated ? `not (${sql})` : sql, emails];
    },
    // read when the fieldset names it, or reads the root without a
    // fieldset, unless it excludes it
    planLoads: (request: KeyLoadRequest) : SqlKeyLoad[] => {
        const excluded = request.keys.some((key) => key.excluded);
        const read = request.keys.length > 0 || request.scopes.includes('');

        return read && !excluded ? [{ scope: '', requires: ['email'] }] : [];
    },
    mount: (entities: ObjectLiteral[]) => {
        for (const entity of entities) {
            entity.contact = `mailto:${entity.email}`;
        }
    },
};
```

Any other operator is refused with `operatorUnsupported`, as the factories below refuse one (a 500 unless a filters `validate` hook turns it away first, see [errors](/guide/errors#mapping-to-http-responses)). The complement is exact because the root's `email` is never null. A resolver serving a key of a joined relation keeps the records the left join misses in its complement: it renders `case when <leaf> then 1 else 0 end = 0` rather than `not (<leaf>)`, which drops them.

A **remote key** (a `temperature` per user from another service) is read for the references of a page (the ids of its users) in one batched call: the load's `fetch`, the same on every adapter (prisma and drizzle select the `reference` with the records and read in `hydrate`; on memory, run the query with `applyQueryAsync()` or `CompiledQuery.applyAsync()` when it answers a Promise; the synchronous `apply()` refuses it with `key-resolver:async-mount`). A resolver deciding by `key.scope` alone (the relation paths reaching a user from the query root it serves), rather than by the context, typed with the core types only, is one object all five adapters run:

```typescript
import type { KeyLoadRequest, ObjectLiteral, ScopedKey } from '@rapiq/core';

// selectReads (the names each scope of `paths` reads) and weather (the
// remote service) are your own.

function userTemperature(paths: string[]) {
    return {
        has: (key: ScopedKey) => key.name === 'temperature' && paths.includes(key.scope),
        // no filter: a remote value is only known after the records were read
        planLoads: (request: KeyLoadRequest) => selectReads(request, paths).map((read) => ({
            scope: read.scope,
            reference: 'id',
            names: read.names,
            // rows of { user_id, temperature } for the ids it receives
            fetch: (ids: unknown[]) => weather.temperatures(ids),
        })),
        mount: (
            entities: ObjectLiteral[],
            { rows, referenceOf }: { rows: ObjectLiteral[], referenceOf: (record: ObjectLiteral) => unknown },
        ) => {
            for (const entity of entities) {
                // referenceOf answers the very id the fetch received
                entity.temperature = rows.find((row) => row.user_id === referenceOf(entity))?.temperature ?? null;
            }
        },
    };
}
```

Hand it to the adapter and read through a runner, as with a factory's resolver; the same call serves a users query on every other adapter, `userTemperature(['user'])` an items query:

```typescript
import { TypeormAdapter } from '@rapiq/adapter-typeorm';

const adapter = new TypeormAdapter({
    queryBuilder: dataSource.getRepository(User).createQueryBuilder('user'),
    keyResolvers: [userTemperature([''])],
});

// fetch, hydrate and the post-fetch pass in one call; the remote
// service reads the users of the page only
const [users, total] = await adapter.findManyAndCount(query);
```

The `findMany()` and `findManyAndCount()` runners of the typeorm, prisma and drizzle adapters run `hydrate` with the semantics below, then the post-fetch pass of the [field conditions](#hidden-keys-are-hidden-after-the-fetch), and return what the fieldset selects: a column selected only for a load or a condition is dropped again. The total counts the records the filters match before pagination. A failing read or mount rejects the call; a second call reads again.

The loads of a record read run one after the other in plan order: a load reads for the references its scope carries once every earlier load mounted, and its mount sees what the earlier ones mounted; a typeorm `hydrate` holds one connection at a time. A `reference` and a column in `requires` name a stored column on sql, typeorm, prisma and drizzle, since a read the fieldset narrows selects them; only memory, whose records keep every property, lets a load correlate on a property an earlier load mounts. A remote source answering several loads at once batches inside its own `fetch`. The keys appended to the selection only for the loads are put back for each mount and dropped again after it. A read or a mount failing fails the call and drops them as well (on sql, hand `merge` the Promise of the rows, see [`@rapiq/adapter-sql`](/packages/adapter-sql#key-value-tables)); a failed prisma or drizzle `hydrate` also drops the relations of rows, and a retry puts both back and mounts only the loads that did not mount yet.

A load reading no rows and requiring no column (a constant, say) still narrows its level when the fieldset names only its keys there (a column of a relation is no column of the root): `@rapiq/adapter-typeorm`, `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` select the level's primary key for it and drop it after the loads (prisma and drizzle with a metadata answering `getPrimaryKey`; one naming none refuses the level with `key-load:primary-key`). `@rapiq/adapter-sql` knows no primary key and refuses such a level the same way: let the load require a column.

A resolver **without `filter`** serves keys no filter reads: a filter leaf on one is refused with `AdapterError.keyResolverUnsupported('filters', key)` (`featureUnsupported('filters:key-resolver')`), traced at the key, so it is answered with a 400. Leave `filter` out whenever the backend cannot express the key's value (a remote source), rather than throwing a hand-built error.

A resolver claiming a key its records store themselves (a column, a relation) would serve it in the column's place. `@rapiq/adapter-typeorm`, `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` look up every key a resolver without a `validate` hook claims, when the key is read, in the entity, model or table its scope reaches (on every relation path), and refuse a stored one with `key-resolver:overlap` (a 500: a configuration fault). `@rapiq/adapter-sql` and `@rapiq/adapter-memory` know no columns: keep a custom resolver's keys apart from them.

The cross-adapter conformance specs (`test/unit/custom-key-resolvers*` of each adapter) implement these patterns, a remote flat key, a remote prefix map (one resolver object all five adapters run), a remote key referenced by two columns, a computed flat key, a computed prefix map and a constant key, on all five adapters, and run them through the runners of the typeorm, prisma and drizzle adapters, with field conditions on the served keys and a page counted before pagination.

## The adapters

Each adapter ships a factory serving keys stored as `(name, value)` rows, either the flat names `keys` (`locale`) or every key below a wildcard `prefix` (`attributes` for `'attributes.*'`):

| Adapter | Factory | The rows | Served on |
|---|---|---|---|
| [@rapiq/adapter-sql](/packages/adapter-sql#key-value-tables) | `keyTableResolver({ table, foreignKey, ... })` | a table, read by follow-up statements (`fragments.loads`) | the relation paths of `paths` |
| [@rapiq/adapter-typeorm](/packages/adapter-typeorm#key-value-table-fields) | `keyTableResolver({ target, foreignKey, ... })` | an entity, read by `hydrate()` | every entity of the owner a query reaches |
| [@rapiq/adapter-prisma](/packages/adapter-prisma#key-resolvers) | `keyRelationResolver({ owner, relation, ... })` | a to-many relation of the model `owner`, selected with the records and mounted by `hydrate()` | every record of the model a query reaches |
| [@rapiq/adapter-drizzle](/packages/adapter-drizzle#key-resolvers) | `keyRelationResolver({ owner, relation, ... })` | a `many` relation of the table `owner`, loaded through `with` and mounted by `hydrate()` | every record of the table a query reaches |
| [@rapiq/adapter-memory](/packages/adapter-memory#key-resolvers) | `keyRowsResolver({ rows, foreignKey, ... })` | an array in memory, mounted onto copies of the records | the relation paths of `paths` |

They agree on the semantics: a filter on a served key is the existence of a matching row (`eq`, `ne`, `in`, `nin`, `null`, `not-null`), its negation the exact complement, and a record without the row, or whose row holds `null`, reads `null`. A shared suite of parity cases (filters, fieldsets, exclusions, name suffix conditions, case variants of a key) runs `@rapiq/adapter-typeorm`, `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` against a real engine and compares each with `@rapiq/adapter-memory`, which runs the same cases itself. `@rapiq/adapter-sql` runs no query itself; `@rapiq/adapter-typeorm` builds on its key table resolver.

## What a record read loads

The adapters agree on what a read loads and which keys it returns, so a query returns the same keys from every backend. A load may fetch more keys than the read returns; the mount and the post-fetch pass drop the rest:

- A scope read **without a fieldset** (the root, or an included relation) loads every name a resolver serves there as a closed set.
- A **fieldset** loads only the names it requests; a fieldset of columns only loads none.
- **Exclusions** subtract from the keys a read returns. A read of a closed set requests fewer names; a whole-prefix load still fetches the excluded keys, and the mount skips them.
- A relation **joined only for a filter** loads nothing.
- A **whole-prefix read** (`fields=attributes`, with `'attributes.*'` allowed) fetches every key below the prefix. The map it returns omits the excluded names and, after the post-fetch pass, the keys failing its name suffix condition. A read without a fieldset never loads a prefix.
- A **named read** mounts only the exact names it requests: a case variant a case-insensitive collation returns as well (`DEPARTMENT` for `department`) is not mounted.

## Hidden keys are hidden after the fetch

A whole-prefix read may carry a [name suffix condition](/guide/fields#wildcards), which hides the keys below the prefix that fail it. A load never narrows by it, and never by an exclusion either: under a case-insensitive collation or `LIKE`, `not like 'app.%'` would drop a key `APP.secret` that the condition `not(startsWith(ITSELF, 'app.'))` keeps. A load narrows only by the names a read requests (`in (<names>)`), and the mount takes only the exact requested names. The keys are hidden by the same post-fetch pass that hides field values, `applyFieldConditions` of `@rapiq/adapter-memory`, which compares them case-sensitively. The `findMany()` / `findManyAndCount()` runners of the typeorm, prisma and drizzle adapters run it after `hydrate`. After an `execute()` and a fetch of your own, run it whenever `hasFieldConditions(query)` is true, after the resolvers mounted their keys:

```typescript
import { hasFieldConditions } from '@rapiq/core';
import { applyFieldConditions } from '@rapiq/adapter-memory';

const { hydrate } = adapter.execute(query);
const entities = await queryBuilder.getMany();

await hydrate(entities);

const data = hasFieldConditions(query) ?
    applyFieldConditions(query.fields, entities) :
    entities;
```

The same pass applies a [field condition](/guide/fields#row-scoped-fields) of a named key below a prefix (`fields=attributes.department` with a condition verdict). A resolver mounts that key as an entry of the map (`attributes['app.theme']` for `attributes.app.theme`), so the condition is judged on the record carrying the map, its owner, never on the map: a failing one removes that entry alone, the other entries stay.

The shared key resolver registry (`KeyResolverRegistry`) and the row-shaped half of these rules live in [`@rapiq/adapter-kit`](/packages/adapter-kit), which the adapters build their key-value factories on.
