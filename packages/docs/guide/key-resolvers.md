# Key Resolvers

A schema declares which keys a client may request; where a key is stored is the adapter's business. Most keys are columns of the record. Some are not: a `fullName` computed from two columns, a `temperature` another service knows, a user's `locale` stored as a row of a `user_settings` table, or every key below a [wildcard](/guide/schemas#wildcards) such as `attributes.*` stored as `(name, value)` rows. A **key resolver** serves such keys for the records of one schema.

A resolver is **generic** when every adapter runs it as it is: it renders no backend fragment (a filter on its key answers a condition) and its loads only read columns of the records or fetch by their reference. `defineComputedKey()` and `defineRemoteKey()` of `@rapiq/core` answer generic resolvers. A resolver over storage of one backend (the key-value factories of each adapter, a resolver rendering SQL) is not.

## Resolvers declared on the schema

A generic resolver is declared where its keys are, on the schema of its records:

```typescript
import { defineComputedKey, defineSchema, defineRemoteKey } from '@rapiq/core';

export const userSchema = defineSchema<User>({
    name: 'user',
    fields: { allowed: ['id', 'first_name', 'last_name', 'fullName', 'temperature'] },
    keyResolvers: [
        defineComputedKey({
            name: 'fullName',
            requires: ['first_name', 'last_name'],
            compute: (user) => `${user.first_name} ${user.last_name}`,
        }),
        defineRemoteKey({
            name: 'temperature',
            // the references are the ids of the users: the reference is `id`
            fetch: async (ids) => new Map((await weather.temperatures(ids as number[])).map((row) => [row.user_id, row.temperature])),
        }),
    ],
});
```

Every adapter reading the schema serves them, with no option of its own. A key is relative to its schema, never to the query's root: the resolvers of `user` serve `fullName` on a users query, `user.fullName` on an items query, and every other relation path reaching a user, two paths of one query included. Declaring a key does not allow it: the allow-lists stay explicit (`fields.allowed` above names `fullName`). Parsing and the URL codec ignore the option. A storage resolver on a schema is a type error (`keyResolvers` takes a `GenericKeyResolver[]`).

A schema travels: one shared between the server and a client bundle carries the `compute` and `fetch` functions of its resolvers, and with them every client they import (the weather service above). Keep such keys on schemas the server alone imports, or register them in the adapter's map instead.

## The adapter's map

A storage resolver, and a generic one kept off the schema, is registered with the adapter, by the name of the schema whose records it serves. `defineKeyResolvers()` builds the map:

```typescript
import { defineKeyResolvers, eq } from '@rapiq/core';
import { TypeormAdapter, keyTableResolver } from '@rapiq/adapter-typeorm';

const keyResolvers = defineKeyResolvers({
    user: [
        keyTableResolver({ target: UserSetting, foreignKey: 'userId', keys: ['locale'], condition: eq('kind', 'ui') }),
    ],
});

const adapter = new TypeormAdapter({ queryBuilder, keyResolvers });

const users = await adapter.findMany(query, { keyResolvers: { user: [auditKey] } });
```

The map is frozen and holds no state, so one module-level map serves every read. A read may add a map of its own (`findMany`, `findManyAndCount`, `execute` and `executeGrouped`, and the options of memory's `applyQuery()`), which serves that read only. The resolvers of a path are those its schema declares, then the adapter's, then the read's, a resolver listed twice counting once; the overlap checks (two resolvers serving one name: `key-resolver:overlap`, or `key-value:overlap` between two key-value sources) run on that merged list. An empty map registers nothing.

### Where the schema of a path comes from

An adapter reads the schema of the records each relation path reaches, the schema object for its declared resolvers and its name for the map:

- A **parsed query** carries the schema it was parsed against (the schema object, registered or not) and the parser's registry, in memory only: no comparison and no encoding reads it, and `mergeQueries()` carries it along (the left query's, else the right one's). It wins over the adapter's options: its relations map through that schema's `schemaMapping` and the registry. Its name names the schema of the root records; a schema **without a name** takes the name from the adapter's `schema` option, else the root records have no schema (their keys are columns) while its relations still map.
- A **query built by hand** (`defineQuery()`, no parser) needs the adapter's `schema` option (the name of the root schema) and its `registry` option (the registry its relations and the declared resolvers come from); without the registry only the root has a schema name, and no schema object.
- A **read with resolvers of a map but no schema information** is refused as a whole, whatever it names (`featureUnsupported('key-resolver:schema')`, a server configuration fault): the adapter never guesses which records a key belongs to. Without schema information no declared resolver is found either: every key is a column. A read without key resolvers is unaffected.
- A relation the registry maps to **no schema** serves no resolved key: its keys are columns.
- A read **continuing** another (`{ clear: false }` on sql and typeorm) keeps that read's key resolvers and its schema: neither the schema its own query carries nor the adapter's options replace it, and its own `keyResolvers` add to the earlier ones. A continuing read with key resolvers whose query was parsed against another root schema is refused (`featureUnsupported('key-resolver:continuation')`, a server configuration fault): a read cannot continue across roots.

`createQuerySchemaNameLookup(query, { schema, registry })` and `createQuerySchemaLookup(query, { schema, registry })` of `@rapiq/core` answer the schema name and the schema object of a path the way the adapters read them.

Each entity, model or table has a schema of its own. An entity of single-table inheritance (`Lead extends Person`) is no exception: declare or register the keys on each schema whose records they serve (`{ person: [settings], lead: [settings, scores] }`).

## Generic resolvers

`defineComputedKey()` and `defineRemoteKey()` answer a generic resolver, a plain object (a copy, `{ ...key }`, is the same resolver), declared on a schema or registered in a map alike. A `'<prefix>.*'` name serves a map of keys below the prefix; a name that is neither an undotted key nor a wildcard prefix is refused when the resolver is created (`key-resolver:name`).

### Computed keys

A computed key derives its value from the columns of its records. The adapter reads the columns `requires` names with the records (and drops them again when the request did not ask for them), then mounts what `compute` answers:

```typescript
import { defineComputedKey, eq, gte, lt } from '@rapiq/core';

const isAdult = defineComputedKey<User>({
    name: 'isAdult',
    requires: ['age'],
    compute: (user) => (user.age === null ? null : user.age >= 18),
    // the condition on the user's columns a filter leaf stands for
    condition: (plan) => {
        if (plan.kind === 'null-check') {
            return eq('age', null);
        }

        if (plan.kind === 'compare' && plan.op === 'eq' && typeof plan.value === 'boolean') {
            return plan.value ? gte('age', 18) : lt('age', 18);
        }

        return undefined;
    },
});
```

A `condition` is optional. Without one, no filter reads the key (`filters:key-resolver`, a 400 traced at the key). With one, the adapter asks it for the **condition** a filter leaf on the key stands for, written on the columns of the key's records, before it plans the filter, and renders that condition like any other filter. The same rules hold on all five adapters:

- **Keep `compute` and the condition consistent.** A filter never reads the computed value: `isAdult` matches the users the condition selects, whatever `compute` would say about them.
- **Placed at the key's relation path.** `user.isAdult eq true` of an items query becomes `user.age >= 18`. `plan.field` is the key relative to its records (`isAdult`, `display.contact` for a key below a prefix).
- **The leaf arrives positive.** `ne`, `nin` and a `not()` around a leaf, an ordering leaf (`not(gte('score', 15))`) or a `size` leaf included, reach the filter as their positive plan (`eq`, `in`, `gte`, `size`), and the adapter negates the answered condition with `not()`, the null-inclusive complement: `ne('isAdult', true)` matches a user whose age is null, as it would match a column holding null.
- **The case policy is the key's.** The condition compares strings as a filter on the key would: folded unless the read's `caseSensitive` names the key, whatever it says about the columns the condition reads (`plan.caseFold` carries the verdict). The engine's own limits apply as to any filter: a mysql `*_ci` collation compares case-insensitively either way, and sqlite's `=` never folds through prisma and drizzle.
- **An empty group is a verdict.** An empty `and()` stands for every record, an empty `or()` for none, negated with the leaf like any answer.
- **A key of an absent record is null.** On a relation path, the condition holds only for related records that exist, tested by their `id` (`ne('<path>.id', null)`, the same default as the reference of a remote key), so those records need an `id` column. An absent record takes the verdict the leaf has for a null value, as a column of the absent realm would: `realm.isFirst eq false` matches no user without a realm, `ne('realm.isFirst', true)` and `eq('realm.isFirst', null)` match every one of them, `inArray('realm.isFirst', [true, null])` too.
- **Fields stay on the records or their to-one relations.** A field crossing a to-many relation (its rows would share the binding of the filter around the key) is refused, as is a field reading a claimed key (no key resolves through another), a condition of the application's own class, and an answer that is no condition, each with `featureUnsupported('filters:key-resolver-condition')`, a server configuration fault. `@rapiq/adapter-sql` sees no relation cardinality, so it cannot refuse a to-many crossing; `@rapiq/adapter-memory`, which sees no relation metadata, refuses an answer reaching an array.
- `undefined` refuses a leaf the key cannot express, like a key without a filter (a 400).

A prefix map computes the keys below its prefix at once:

```typescript
const display = defineComputedKey<User>({
    name: 'display.*',
    requires: ['email', 'id'],
    compute: (user) => ({ contact: `mailto:${user.email}`, label: `#${user.id}` }),
});
```

### Remote keys

A remote key reads its value from another source. The adapter reads the `reference` of the records (`id` unless the resolver names another column, on every adapter), calls `fetch` with the distinct references, and mounts the value its `Map` holds for the reference of each record (`null` for a reference it holds none for):

```typescript
import { defineRemoteKey } from '@rapiq/core';

const temperature = defineRemoteKey({
    name: 'temperature',
    // `fetch` receives `unknown[]`: the values of the reference column
    fetch: async (ids) => new Map((await weather.temperatures(ids as number[])).map((row) => [row.user_id, row.temperature])),
});
```

A record identified otherwise names its columns: `reference: 'uuid'`, or a list for a composite key.

A reference of several columns hands `fetch` one object per distinct combination (`{ lat, lon }`), compared by value; key the answer by those very objects. With a prefix name, `fetch` answers a map of keys per reference:

```typescript
const forecast = defineRemoteKey({
    name: 'forecast.*',
    reference: ['lat', 'lon'],
    fetch: async (spots) => {
        const forecasts = await weather.forecasts(spots as { lat: number, lon: number }[]);

        // the objects the fetch received are the keys of the answer
        return new Map(spots.map((spot, index) => [spot, { high: forecasts[index].high, low: forecasts[index].low }]));
    },
});
```

A reference listing one column (`['id']`, or `['id', 'id']`) is that column: plain values, no objects. `fetch` runs once per relation path the key's schema appears at, after the records were read: two paths of one schema read separately, never in one batch. A remote value is only known after the read, so no filter reads it (`filters:key-resolver`, a 400). A `fetch` answering no `Map` is refused (`key-resolver:fetch`). On memory, a `fetch` answering a Promise needs `applyQueryAsync()` or `CompiledQuery.applyAsync()`; the synchronous `apply()` refuses it with `key-resolver:async-mount`.

## Storage factories

Each adapter ships a factory serving keys stored as `(name, value)` rows, either the flat names `keys` (`locale`) or every key below a wildcard `prefix` (`attributes` for `'attributes.*'`). Register it under the schema of the records its rows hang off:

| Adapter | Factory | The rows |
|---|---|---|
| [@rapiq/adapter-sql](/packages/adapter-sql#key-value-tables) | `keyTableResolver({ table, foreignKey, ... })` | a table, read by follow-up statements (`fragments.loads`) |
| [@rapiq/adapter-typeorm](/packages/adapter-typeorm#key-value-table-fields) | `keyTableResolver({ target, foreignKey, ... })` | an entity, read by `hydrate()` |
| [@rapiq/adapter-prisma](/packages/adapter-prisma#key-resolvers) | `keyRelationResolver({ relation, ... })` | a to-many relation of the model, selected with the records and mounted by `hydrate()` |
| [@rapiq/adapter-drizzle](/packages/adapter-drizzle#key-resolvers) | `keyRelationResolver({ relation, ... })` | a `many` relation of the table, loaded through `with` and mounted by `hydrate()` |
| [@rapiq/adapter-memory](/packages/adapter-memory#key-resolvers) | `keyRowsResolver({ rows, foreignKey, ... })` | an array in memory, mounted onto copies of the records |

On sql, typeorm and memory a row points at its record through `foreignKey`, which holds the record's `reference` (default: the primary key of the entity on typeorm, `id` on sql and memory); on prisma and drizzle the rows are a relation of the record. They agree on the semantics: a filter on a served key is the existence of a matching row (`eq`, `ne`, `in`, `nin`, `null`, `not-null`), its negation the exact complement, and a record without the row, or whose row holds `null`, reads `null`. `@rapiq/adapter-typeorm` builds on the key table resolver of `@rapiq/adapter-sql`, and refuses a key table whose target joins on `foreignKey` to another entity than the one of its schema (`key-value:schema`).

## The low-level seam

`defineComputedKey()` and `defineRemoteKey()` cover a computed or remote key; any other storage is a resolver you write against the seam of `@rapiq/core`, which knows nothing about rows or tables:

```typescript
import type {
    ConditionPlan,
    ICondition,
    KeyMount,
    MaybeAsync,
    ObjectLiteral,
} from '@rapiq/core';

type SchemaKey = {
    schema: string, // the name of the schema of the key's records
    name: string,   // the key relative to them
    excluded?: boolean,
    // which keys below the prefix a whole-prefix read returns
    nameSuffixCondition?: ICondition,
};

type KeyLoadRequest = {
    keys: SchemaKey[], // the claimed keys of the fieldset at one relation path, included and excluded
    whole: boolean,    // whether the records at that path are read without a fieldset
};

interface IKeyResolver<CONTEXT = unknown, FRAGMENT = unknown, LOAD = unknown, LOADED = unknown> {
    // is this key mine? false: the adapter treats it as a column
    has(key: SchemaKey, context: CONTEXT): boolean;
    // a filter leaf on a claimed key as a condition on the key's records,
    // asked before the filter is planned; undefined leaves the leaf to `filter`
    condition?(key: SchemaKey, plan: ConditionPlan, context: CONTEXT): ICondition | undefined;
    // a filter leaf on a claimed key as a backend fragment; without
    // either, the keys are not filterable
    filter?(key: SchemaKey, plan: ConditionPlan, context: CONTEXT): FRAGMENT;
    // the batched loads a read needs at one relation path; no rows are fetched here
    planLoads(request: KeyLoadRequest, context: CONTEXT): LOAD;
    // write what one load read onto its records
    mount(entities: ObjectLiteral[], loaded: LOADED): MaybeAsync<void>;
    // optional: the names it serves, for the overlap checks
    readonly keyMount?: KeyMount;
    // optional: check itself against the resolvers of its schema, once
    validate?(resolvers: readonly IKeyResolver<CONTEXT>[], context: CONTEXT): void;
}
```

Each backend fixes the generics once, exported from the adapter itself (`MemoryKeyResolver`, `SqlKeyResolver`, `TypeormKeyResolver`, `PrismaKeyResolver`, `DrizzleKeyResolver`, each with its `*KeyContext`, `*KeyLoad` and `*KeyLoaded`, and a `*KeyFragment` except on typeorm, which renders the `SqlKeyFragment` of `@rapiq/adapter-sql`). The context of a key or a load carries the relation path of its records (`context.path`), for the rare resolver rendering against it.

The adapter splits a query key by the relation paths it knows, longest first, never at its last dot alone, and asks the resolvers of the schema of each reading's records (`resolveKey()`): `user.locale` of an items query is the key `{ schema: 'user', name: 'locale' }` at the path `user`. Two resolvers of one schema claiming one key are a configuration fault (`featureUnsupported('key-resolver:overlap')`). A resolver that can tell such a fault from its declaration alone implements `validate`, which the adapter runs once when it is constructed (and for a read adding resolvers), so the fault surfaces at boot rather than on the first request reading the key.

`planLoads` is asked once per relation path the resolver's schema appears at and answers what to read; the adapter places the loads at that path. A load may carry:

| Load member | Meaning |
|---|---|
| a read | `fetch(referenceIds)` on every adapter (the rows, or a Promise of them; never called without references); on sql also `build(referenceIds)` (a statement the caller runs), on prisma and drizzle also a `relation` (with `args`) selected with the records, whose rows reach the mount with `recordOf(row)`, never next to a `fetch` (`key-load:read`). A load without one reads no rows and mounts with none. |
| `reference` | The property of the records the rows of the read point at (`id`), or several (`['lat', 'lon']`): the read runs for the distinct values of one, or for one object per distinct combination of several (`{ lat, lon }`; a combination holding `null` references nothing). Values are compared by type and value: `1` and `'1'` are two references, two equal dates, binaries or bigints one, the first met; a value that is none of a string, a number, a bigint, a boolean, a date or a binary (a relation object, a JSON value) is refused with `key-load:reference`, and `referenceOf(record)` hands the mount the reference of a record, for several columns the very object the read received. A list of one column (`['id']`) is that column: plain values, no objects. A load reading through `fetch` or `build` names it (one without it is refused with `key-load:reference` when the read is planned); one reading none leaves it out. A read whose fieldset narrows the records selects its columns and drops them again after the loads, unless the fieldset picked them itself. |
| `requires` | Columns of the records the `mount` reads (`email` for a computed `contact`). A read whose fieldset narrows the records selects them too and drops them again after the loads, unless the fieldset picked them itself. Memory records keep every property, so it has no effect there. |

A `reference` or `requires` column is a property of the records, named plainly. A dotted path, or a name with an escaped dot (`a\.b`, the one property `a.b`), is accepted only where the adapter selects and strips it: on typeorm a column of an embedded (`identity.id`), on memory any path or name. Elsewhere, and for a column of a relation (`realm.id`), the load is refused when the read is planned, with `key-load:reference` or `key-load:requires` (a 500: the resolver's fault); correlate on the relation's foreign key (`realm_id`) instead. A reference of several columns keys its objects by the names as written, so an embedded one answers `{ 'identity.id': 'b1', label: 'one' }`.

A **condition** (`condition`) is adapter independent and follows the rules of [computed keys](#computed-keys): it answers the positive leaf, the adapter negates it, compares it by the key's case policy and pins it to related records that exist. A **fragment** (`filter`) renders the leaf in the backend's own terms and reads `negated` itself; an answer the adapter cannot render (no predicate on memory, no statement and parameters on sql) is refused with `filters:key-resolver-fragment`. The storage factories answer fragments, and so does this computed `contact` on sql:

```typescript
import type { ConditionPlan, KeyLoadRequest, ObjectLiteral, SchemaKey } from '@rapiq/core';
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
    has: (key: SchemaKey) => key.name === 'contact',
    filter: (key: SchemaKey, plan: ConditionPlan, { filters, path }: SqlKeyContext) : SqlKeyFragment => {
        // the email of the records the key belongs to: the root, or a
        // joined relation (`buildField` registers the join)
        const field = filters.buildField(path ? `${path}.email` : 'email');

        // eq and ne with null arrive as a `null-check` plan. `email` is
        // NOT NULL: it is null only on a related record the join misses,
        // whose contact is null too
        if (plan.kind === 'null-check') {
            return [`${field} is ${plan.negated ? 'not ' : ''}null`, []];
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
            `${fold(field)} in (${filters.buildParamsPlaceholders(emails).map(fold).join(', ')})` :
            '1 = 0';

        // the null-inclusive complement: a related record the join
        // misses matches, where not (<leaf>) would drop it
        return [plan.negated ? `case when ${sql} then 1 else 0 end = 0` : sql, emails];
    },
    // read when the fieldset names it, or reads the records without a
    // fieldset, unless it excludes it
    planLoads: (request: KeyLoadRequest) : SqlKeyLoad[] => {
        const excluded = request.keys.some((key) => key.excluded);
        const read = request.keys.length > 0 || request.whole;

        return read && !excluded ? [{ requires: ['email'] }] : [];
    },
    mount: (entities: ObjectLiteral[]) => {
        for (const entity of entities) {
            entity.contact = `mailto:${entity.email}`;
        }
    },
};
```

Any other operator is refused with `operatorUnsupported`, as the factories refuse one (a 500 unless a filters `validate` hook turns it away first, see [errors](/guide/errors#mapping-to-http-responses)). A fragment reads the columns of the records at `path`, the root or a joined relation, and a key of a related record the left join misses is null: the null check matches it, and the complement keeps it, rendering `case when <leaf> then 1 else 0 end = 0` rather than `not (<leaf>)`, which drops it. On the root, where `email` is never null, both read as usual.

## Rules every adapter shares

A claimed key is only known once loaded, after the record was read, so it is refused for a sort, a group and an aggregate (`assertKeyUsage()`: `featureUnsupported('sorts:key-resolver')`, `groups:key-resolver`, `aggregates:key-resolver`). A key is no relation either: an include naming one (`include=attributes` for a prefix resolver) is refused with `relations:key-resolver`, and a prefix is read whole through the fieldset (`fields=+attributes` next to the default projection, `fields=attributes` alone; see the [migration note](/guide/relations#key-value-relations)). The parsers refuse an include of a wildcard prefix the schema declares before it reaches an adapter. A field's [condition](/guide/fields#row-scoped-fields), which hides the field's value on some rows, is refused only when one of its operands reads a claimed key (`fields:condition-key-resolver`). An operand is a key of the records the field is read from, so only a claim on them or a relation below them counts. An operand `ITSELF` addresses the record itself and is fine, and an excluded field's condition never runs. The refusal of a sort, a group, an aggregate or an include carries an issue trace at the key the request named, so it is answered with a 400 like a parse failure (see [errors](/guide/errors#mapping-to-http-responses)). The condition's refusal carries none: the condition is the server's own, attached by a fields hook, so the refusal is a server configuration fault (a 500).

A resolver claiming a key its records store themselves (a column, a relation) would serve it in the column's place. `@rapiq/adapter-typeorm`, `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` look up every key a resolver claims, when the key is read, in the entity, model or table of its records, and refuse a stored one with `key-resolver:overlap` (a 500: a configuration fault); a read without a fieldset is refused the same way when a key-value source or a declared key would mount a name the records store. `@rapiq/adapter-sql` and `@rapiq/adapter-memory` know no columns: keep a custom resolver's keys apart from them.

The `findMany()` and `findManyAndCount()` runners of the typeorm, prisma and drizzle adapters run `hydrate` with the semantics below, then the post-fetch pass of the [field conditions](#hidden-keys-are-hidden-after-the-fetch), and return what the fieldset selects: a column selected only for a load or a condition is dropped again. The total counts the records the filters match before pagination. A failing read or mount rejects the call; a second call reads again.

The loads of a record read run one after the other in plan order: a load reads for the references its records carry once every earlier load mounted, and its mount sees what the earlier ones mounted; a typeorm `hydrate` holds one connection at a time. A `reference` and a column in `requires` name a stored column on sql, typeorm, prisma and drizzle, since a read the fieldset narrows selects them; only memory, whose records keep every property, lets a load correlate on a property an earlier load mounts. The keys appended to the selection only for the loads are put back for each mount and dropped again after it. A read or a mount failing fails the call and drops them as well (on sql, hand `merge` the Promise of the rows, see [`@rapiq/adapter-sql`](/packages/adapter-sql#key-value-tables)); a failed prisma or drizzle `hydrate` also drops the relations of rows, and a retry puts both back and mounts only the loads that did not mount yet.

A load reading no rows and requiring no column (a constant, say) still narrows its level when the fieldset names only its keys there (a column of a relation is no column of the root): `@rapiq/adapter-typeorm`, `@rapiq/adapter-prisma` and `@rapiq/adapter-drizzle` select the level's primary key for it and drop it after the loads (prisma and drizzle with a metadata answering `getPrimaryKey`; one naming none refuses the level with `key-load:primary-key`). `@rapiq/adapter-sql` knows no primary key and refuses such a level the same way: let the load require a column.

## What a record read loads

The adapters agree on what a read loads and which keys it returns, so a query returns the same keys from every backend. A load may fetch more keys than the read returns; the mount and the post-fetch pass drop the rest:

- Records read **without a fieldset** (the root, or an included relation) load every flat name their keys serve as a closed set.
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

The same pass applies a [field condition](/guide/fields#row-scoped-fields) of a named key below a prefix (`fields=attributes.department` with a condition verdict). A resolver mounts that key as an entry of the map (`attributes['app.theme']` for `attributes.app.theme`), so the condition is judged on the record carrying the map, never on the map: a failing one removes that entry alone, the other entries stay.

The generic resolvers and the mounts every resolver shares (`flatKeyMount()`, `prefixKeyMount()`, `projectKeyRead()`, `assertKeyMountOverlap()`) live in `@rapiq/core`; the shared key resolver registry (`KeyResolverRegistry`), the filter pre-pass and the row-shaped half of these rules live in [`@rapiq/adapter-kit`](/packages/adapter-kit), which the adapters build their factories on.
