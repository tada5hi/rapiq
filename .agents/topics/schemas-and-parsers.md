# Schemas and parser contracts

### Schema definition (core)

```typescript
import { SchemaRegistry, defineSchema } from '@rapiq/core';

const userSchema = defineSchema<User>({
    name: 'user',
    fields: { allowed: ['id', 'name', 'email', 'age'] },
    filters: { allowed: ['id', 'name', 'email'] },
    relations: { allowed: ['realm', 'items'], mapping: { abc: 'items' } },
    sorts: { allowed: ['id', 'name'], default: { name: 'DESC' } },
    schemaMapping: { items: 'item' },   // relation name -> registered schema name
});

const registry = new SchemaRegistry();
registry.add(userSchema);
```

Field paths are typed via recursive generics (`NestedKeys<T>`, depth-limited) so `allowed`/`default` keys are checked against the record type.

### ResolutionScope (core)

`ResolutionScope` (`packages/core/src/schema/resolver/`) is the single owner of key resolution — schema-input normalization, alias mapping, allow-list verdicts, relation traversal through the registry (`schemaMapping`-aware, works from unregistered `Schema` instances too) and the throw-vs-drop failure policy with per-parameter error-class selection. Parsers build one scope per `parse()` call and consume two questions:

```typescript
const scope = ResolutionScope.for(registry, Parameter.SORTS, options.schema, {
    relations: options.relations,           // parsed relations gate relation segments
    throwOnFailure: options.throwOnFailure, // context override, inherited by child scopes
});
scope.resolveKey('items.title'); // KeyResolution: { ok, name, path, scope } | { ok: false, code, input, segment }
scope.descend('items');          // child ResolutionScope bound to the related schema, or a failure verdict
```

Parameter quirks (fields `execute()`, filter value parsing) stay in the parsers, reached via the `scope.schema` escape hatch. Scopes created without any schema input are *unbound* and impose no traversal constraints (required for schemaless codec round-trips). The interior of an array operator (`size`/`elemMatch`/`all`) comes from `descendElement()`: a registered relation binds the related schema, every other target an *element* scope that never consults the registry (#1005): `array` mode (JSON column) takes dotted keys as opaque element sub-paths, `relation` mode (declared relation, schema unregistered) refuses dotted keys and array-operator targets with `schemaUnresolvable`, and a nested interior keeps its mode. An `ITSELF` target keeps the enclosing interior scope (never `forElement()` on a bound scope); dialects must not build their own unbound interior scope. Array-operator targets resolve with `{ relationTarget: true }`, which gates a relation by `checkRelationTarget()` and any other field by `checkArrayTarget()` (`filters.arrays`).

A key-value relation (`relations.keyValue`, root schema only) stops key splitting in `ResolutionScope`: `resolveKey('attributes.app.theme')` returns the relation as the path and `app.theme` as the name, with a child scope that keeps the obligation sink and refuses sorts and further descent. Below the root a name the governing schema declares as key-value fails closed (`pathNotPermitted`) for every parameter, even when a registered schema is mapped to it, and a bare key-value relation name is no sort key. Concrete keys reach the parent schema's `fields` and filters hooks as `<relation>.<key>`, and a fields group naming keys implies the include. `BaseQueryParser` binds the parent `fields` hook (with the parse context) onto each included key-value `Relation` as a deferred key gate (`keyValueGate`) that adapters run on whole-map loads; an alias landing inside a key-value relation (`descendKeyValuePrefix`) continues its keys in every dialect.

A wildcard entry (`'attributes.*'`) keeps a key below its prefix whole in the scope that declares it. A whole-prefix read (`fields=attributes`, or a `default` reaching one through a relation) is judged once by the governing schema's fields hook under the name `attributes.*` (`scopePathOf` maps that key to the prefix's path), records no terminal relation obligation, and its condition verdict becomes `Field.nameSuffixCondition`, which hides the keys whose suffix after the prefix fails it (`ITSELF` leaves only), attached by `SimpleFieldsParser.takeNameSuffixConditions`. The consumer's post-fetch pass (`applyFieldConditions` of `@rapiq/adapter-memory`, case-sensitive) is authoritative for it on every map, a map column or one a key resolver mounted; no built-in load narrows by it (nor by an exclusion), since a negation under a case-insensitive collation or `LIKE` drops a case variant the pass keeps. `hasFieldConditions`/`isCacheable` count it like a field condition.

### Parsers (dialects of input)

The query parsers extend `BaseQueryParser` from core and compose one sub-parser per parameter:

- **`SimpleParser`** (`packages/parser-simple/src/module.ts`) — plain object input, URL-query-like:
  ```typescript
  parser.parse({
      fields: ['id', 'name'],
      filters: { name: 'John', age: '>=18' },
      pagination: { limit: 10, offset: 0 },
      relations: ['realm', 'items'],
      sorts: { name: 'DESC' },
  }, { schema: 'user' });
  ```
- **`ExpressionParser`** (`packages/parser-expression/src/module.ts`) — function-call filter expressions (values always single-quoted), tokenizer + recursive-descent parser producing the same `Filters`/`Filter` AST:
  ```
  or(and(eq(name, 'John'), gte(age, '18')), in(status, 'active', 'pending'))
  ```
- **`MongoParser`** (`packages/parser-mongo/src/module.ts`) — MongoDB-style filter documents with typed values (`$`-operator objects, `$and`/`$or`/`$nor` compounds, De Morgan `$not`/`$nor` negation, `$elemMatch`; six `$contains`-family operators are rapiq extensions). Only `filters` is mongo-flavored — the other four parameters reuse the simple sub-parsers. Two-class failure model: grammar errors (unknown/misplaced `$`-operators, malformed values) always throw `FiltersParseError`; field-key/allow-list failures follow the schema drop-vs-throw policy:
  ```typescript
  parser.parse({
      filters: { $or: [{ name: 'John' }, { age: { $gte: 18, $lt: 65 } }] },
  }, { schema: 'user' });
  ```
