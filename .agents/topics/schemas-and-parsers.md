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

Filter value casting has one owner: `applyFiltersSchemaValidation` in core runs `castFilterValue` on resolved leaves, before the `validate` hooks, with the type `ResolutionScope.fieldType()` finds through `lookupOwner()` (never in an element scope, and only when the operation supplied the schema, `rootBound`). A dialect passes the raw text of a typed field and never guesses or casts itself; both schema-aware URL encoders call the same function so `decode(encode(q))` is exact. A refusal (`FILTER_VALUE_TYPE_INVALID`, `FILTER_OPERATOR_TYPE_INVALID`) follows the throw-or-drop policy of the owner or root schema, whichever is stricter. A null (any case in the bracket dialect, the bare literal in expression) is a null check on every type, `string` included, and is never cast; the adapters' asserts share `collectFieldTypeMismatches`, and of `schema/field-type/` only `castFilterValue`, `toSafeInteger` (the pagination parser reads `limit` and `offset` with it), `readsFilterValueAsText`, `collectFieldTypeMismatches`, `normalizeFieldType`, `isFieldType` and `stringifyFieldType` are public. A schema stores every type in the object form (`{ type, format?, enum? }`), so consumers compare `type.type` and `format`, never a short name.

Core has no key-value vocabulary: an open key set is a wildcard entry, storage is the adapters' `keyResolvers`, registered by schema name (#1050). A parsed query carries no schema: it is the request alone. The schema graph is server configuration, so adapters read the schema of each relation path from their own `schema`/`registry` options through `SchemaRegistry.resolve(root, path)` (relations walk the parent's `schemaMapping`, else the relation's own name). `RelationsSchema` refuses a leftover `keyValue` option, like any option it does not know, with a `SchemaError` (`KEY_UNKNOWN`) at definition time: ignored, it would turn the side table into a plain relation. A wildcard entry (`'attributes.*'`) keeps a key below its prefix whole in the scope that declares it, at any depth, and an alias landing below a prefix (`custom` mapped to `attributes.app`) continues it. A wildcard prefix is never a relation: `Schema` refuses one it also declares a relation, `descend()` never enters it, no parameter descends through it (`Schema.isWildcardPrefix`, checked in `checkSegment`: a path through it is `keyPathNotAllowed`, also where the parameter lacks the wildcard entry), and the relations parameter refuses it (`keyNotAllowed`), so `include=attributes` is dropped or thrown like an undeclared relation. A whole-prefix read (`fields=attributes`, or a `default` reaching one through a relation) is judged once by the governing schema's fields hook under the name `attributes.*` (`scopePathOf` maps that key to the prefix's path), records no terminal relation obligation, and its condition verdict becomes `Field.nameSuffixCondition`, which hides the keys whose suffix after the prefix fails it (`ITSELF` leaves only), attached by `SimpleFieldsParser.takeNameSuffixConditions`. The consumer's post-fetch pass (`applyFieldConditions` of `@rapiq/adapter-memory`, case-sensitive) is authoritative for it on every map, a map column or one a key resolver mounted; no built-in load narrows by it (nor by an exclusion), since a negation under a case-insensitive collation or `LIKE` drops a case variant the pass keeps. `hasFieldConditions`/`isCacheable` count it like a field condition.

`fields.required` (#1105) names root columns of a schema's record (refused at definition time when dotted, a wildcard, reserved or a relation). A `mapping` alias is refused as a required name too. `SimpleFieldsParser.planRequired` adds the missing ones after the fallback and fail-closed passes to every emitted level (the root, an included relation) the projection narrows: one holding a visible non-exclude field at or below it (`hasVisibleFieldBelow`: wildcard keys and deeper relation fields count), since every backend narrows such a level. A level holding none is read whole and left alone (typeorm's `hydrationMode: 'key'` then hydrates the primary key only). The fields policy decides visibility, judged on the column's own name: a name outside the allow-list, or one a hook rejects, becomes `Field.internal`, which every backend selects like any field and the post-fetch pass removes from every row (`applyFieldConditions` treats it as a condition no row passes; adapter-kit's `stripFieldConditions` keeps the flag). An internal field counts for `hasFieldConditions` but not `isCacheable` (it is part of the query); the URL encoders leave it off the wire and refuse (`fields:internal`) only when its level would keep no visible field. A merge refuses to let an internal field survive visible. Levels are walked by canonical relation path (`lookupRelation`, never alias resolution), and the required columns a parse misses are judged in the same hook batch as the position's own names. A required relation, wildcard name or alias set on the sub-schema after definition is refused when the parser would append it. TypeORM selects a `select: false` required column of a level read whole (`FieldsAdapter.selectRequiredColumns`, schema from the adapter's `schema`/`registry`) and the runners remove it after the post-fetch pass.

A relation the schema declares (`relations.default`/`allowed` or `schemaMapping`) that a client names whole in a fieldset (`fields=id,user`) is parsed as the relation's group without names: the related schema's input-less projection, judged by its hooks, never a bare `Field('user')`; one the includes or the relation policy leave out is refused through `checkRelationTarget()` (#1075). The `default`/`allowed` expansion never converts a relation it lists into a group (that would chain joins through cyclic schemas and record traversals the client never sent): it leaves out one with a fields policy, or one the includes leave out. Only a related schema without `allowed`/`default`, or none registered, keeps a bare pick. Memory, prisma and drizzle hydrate a bare relation pick whole, so a parsed query must not hand one to them past a related schema's fields policy. `isDeclaredRelation()` (the declaration alone: a column named like a registered schema stays a column, #1091) and `lookupRelation()` are the side-effect free `ResolutionScope` checks behind it; an undeclared relation stays a bare name, so a pick is protected only when declared. The same declaration decides whether a comparison, sort or field on a leaf reaches the relations hook as a traversal; an array-operator target (`relationTarget`) still classifies by `isRelationLeaf()` (registry or declaration), fail-closed per #1001, and `filters.arrays` is the opt-out for a JSON array column named like a schema. Dotted paths still descend by registry name.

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
