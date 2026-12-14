# Changelog

## [2.12.0](https://github.com/tada5hi/rapiq/compare/core-v2.11.0...core-v2.12.0) (2026-12-14)


### Features

* **core:** derive field types from a JSON Schema ([#1122](https://github.com/tada5hi/rapiq/issues/1122)) ([03e25f2](https://github.com/tada5hi/rapiq/commit/03e25f2d9ae2f6b285eb295dd1f23cddc4b403c5))
* strict pagination numbers, toSafeInteger and a generic Result type ([#1129](https://github.com/tada5hi/rapiq/issues/1129)) ([6a979dd](https://github.com/tada5hi/rapiq/commit/6a979dde4e1ff5325da3d050bd8beef508914ddc))
* typed-receiver codec options and a strict, types-only filter check ([#1128](https://github.com/tada5hi/rapiq/issues/1128)) ([7eff54a](https://github.com/tada5hi/rapiq/commit/7eff54ab2dfc30d1cf545dd91dda97d060d2c66a))

## [2.11.0](https://github.com/tada5hi/rapiq/compare/core-v2.10.0...core-v2.11.0) (2026-12-11)


### Features

* **core:** replace a filter leaf its field type refuses instead of dropping it ([#1119](https://github.com/tada5hi/rapiq/issues/1119)) ([f3d2f42](https://github.com/tada5hi/rapiq/commit/f3d2f42b8aca210f0f86a525df04260c5cbe2c45))

## [2.10.0](https://github.com/tada5hi/rapiq/compare/core-v2.9.0...core-v2.10.0) (2026-12-11)


### Features

* **core:** add a bigint field type ([#1115](https://github.com/tada5hi/rapiq/issues/1115)) ([398f7bf](https://github.com/tada5hi/rapiq/commit/398f7bfb61ec7378cb6e17470e0fb507eba246bc))
* declare a type per schema field and cast filter values by it ([#1113](https://github.com/tada5hi/rapiq/issues/1113)) ([3fa93ea](https://github.com/tada5hi/rapiq/commit/3fa93eaeb9e2a1ddafd426f202654b031d6ff2ff))
* describe field types as openapi-style type and format ([#1116](https://github.com/tada5hi/rapiq/issues/1116)) ([4396a1e](https://github.com/tada5hi/rapiq/commit/4396a1e831e599ddb934743a35daa1dcaf3e5e90))


### Bug Fixes

* harden field types and json/timestamp binding before the 2.10 release ([#1117](https://github.com/tada5hi/rapiq/issues/1117)) ([11be10f](https://github.com/tada5hi/rapiq/commit/11be10f5791d99313b26412bc923fcdb4075aaaa))

## [2.9.0](https://github.com/tada5hi/rapiq/compare/core-v2.8.1...core-v2.9.0) (2026-12-08)


### Features

* **core:** let a schema name the columns every read fetches ([#1108](https://github.com/tada5hi/rapiq/issues/1108)) ([3d012c8](https://github.com/tada5hi/rapiq/commit/3d012c836f0d946888ebf87f3cf5b1917c61d54c))


### Bug Fixes

* **core:** admit only declared relations on a schema without a relation list ([#1107](https://github.com/tada5hi/rapiq/issues/1107)) ([5131fd5](https://github.com/tada5hi/rapiq/commit/5131fd5f21a8ecef28b09066054a9954cf31c923))
* **core:** refuse a malformed relation segment no allow-list governs ([#1098](https://github.com/tada5hi/rapiq/issues/1098)) ([067f5d2](https://github.com/tada5hi/rapiq/commit/067f5d244a35c6b9188b0b1b3728f915e33e0369))

## [2.8.1](https://github.com/tada5hi/rapiq/compare/core-v2.8.0...core-v2.8.1) (2026-12-07)


### Bug Fixes

* read a field as a relation pick only when the schema declares it ([#1092](https://github.com/tada5hi/rapiq/issues/1092)) ([568efc3](https://github.com/tada5hi/rapiq/commit/568efc37af3817c4b925566c7535afa3b75089c2))

## [2.8.0](https://github.com/tada5hi/rapiq/compare/core-v2.7.0...core-v2.8.0) (2026-12-07)


### Features

* let an index entry name a key a key resolver serves ([#1087](https://github.com/tada5hi/rapiq/issues/1087)) ([06db1dc](https://github.com/tada5hi/rapiq/commit/06db1dc1c1c7a8e888e0e943f32838b44a34fc85))


### Bug Fixes

* read a relation a field names whole alike in every adapter ([#1084](https://github.com/tada5hi/rapiq/issues/1084)) ([16b312a](https://github.com/tada5hi/rapiq/commit/16b312a0e96efaaed53f6e198fd7494faa076e03))

## [2.7.0](https://github.com/tada5hi/rapiq/compare/core-v2.6.0...core-v2.7.0) (2026-12-06)


### Features

* **core:** accept a map-typed key-value relation in a typed schema ([#1042](https://github.com/tada5hi/rapiq/issues/1042)) ([0b0ecfe](https://github.com/tada5hi/rapiq/commit/0b0ecfe1464e8c740f91c0abb4d8e497429b909e)), closes [#1039](https://github.com/tada5hi/rapiq/issues/1039)
* **core:** add the key resolver seam and @rapiq/adapter-kit ([#1055](https://github.com/tada5hi/rapiq/issues/1055)) ([dbdaea6](https://github.com/tada5hi/rapiq/commit/dbdaea6969577e2d496def0674e89ebe21de1997))
* **core:** admit wildcard keys in allow-lists ([#1051](https://github.com/tada5hi/rapiq/issues/1051)) ([e53ddf3](https://github.com/tada5hi/rapiq/commit/e53ddf3905e297185339e3a866c9a5abb2c5c1c4))
* **core:** give client-caused adapter and codec errors an issue trace ([#1045](https://github.com/tada5hi/rapiq/issues/1045)) ([4dc1655](https://github.com/tada5hi/rapiq/commit/4dc16558f2b80b84273a602c4bb4ec422c509979))
* declare portable key resolvers on the schema and filter them through conditions ([#1078](https://github.com/tada5hi/rapiq/issues/1078)) ([625ae77](https://github.com/tada5hi/rapiq/commit/625ae7791b26856cb6d34d9700a2aee11638c0b6))
* let key resolvers serve any source ([#1073](https://github.com/tada5hi/rapiq/issues/1073)) ([a682353](https://github.com/tada5hi/rapiq/commit/a68235322b5ff5a728e5096c24ed3084430fad33))
* register key resolvers by schema and read keys relative to it ([#1077](https://github.com/tada5hi/rapiq/issues/1077)) ([6829a51](https://github.com/tada5hi/rapiq/commit/6829a510a9f472bfd590458c265396a6750de52e))


### Bug Fixes

* **core:** stop resolving a relation path below an unknown segment ([#1080](https://github.com/tada5hi/rapiq/issues/1080)) ([69dade5](https://github.com/tada5hi/rapiq/commit/69dade5b31e6a253f066884caf77e6ff105016c4))

## [2.6.0](https://github.com/tada5hi/rapiq/compare/core-v2.5.1...core-v2.6.0) (2026-12-04)


### Features

* **adapter-drizzle:** add assertSchemaMatchesTable and correct the fields hook docs ([#1021](https://github.com/tada5hi/rapiq/issues/1021)) ([91a8948](https://github.com/tada5hi/rapiq/commit/91a8948134c4eeaceb90705ab9753f769e8203c2))
* allow dashes, colons and a leading digit in key-value keys ([82dc620](https://github.com/tada5hi/rapiq/commit/82dc620fefb7f2b59c10f3d1ab0297d515db0141)), closes [#1036](https://github.com/tada5hi/rapiq/issues/1036)
* keyed relations over key-value side tables ([#1016](https://github.com/tada5hi/rapiq/issues/1016)) ([580b469](https://github.com/tada5hi/rapiq/commit/580b469d17661a3410a18bd64f9af4c365cc0435))
* serve fields from key-value side tables ([#1013](https://github.com/tada5hi/rapiq/issues/1013)) ([370f7e0](https://github.com/tada5hi/rapiq/commit/370f7e043872f4ee6ffb09d605899f330b5770aa))


### Bug Fixes

* close config footguns and small gate bugs from the audit ([#1024](https://github.com/tada5hi/rapiq/issues/1024)) ([7f8d839](https://github.com/tada5hi/rapiq/commit/7f8d839179f96dd09bec35583b52ed3fe558c425)), closes [#1019](https://github.com/tada5hi/rapiq/issues/1019)
* close schema gate gaps in array interiors, keyed names, implicit fields and kv nulls ([#1020](https://github.com/tada5hi/rapiq/issues/1020)) ([25d4592](https://github.com/tada5hi/rapiq/commit/25d45922dbae0fa2de5f6a6e113a88d7e0d30aca))
* close the remaining audit follow-ups from [#1019](https://github.com/tada5hi/rapiq/issues/1019) ([#1026](https://github.com/tada5hi/rapiq/issues/1026)) ([bc0a459](https://github.com/tada5hi/rapiq/commit/bc0a459cea908509427eddd60baf5023d0f81a32))

## [2.5.1](https://github.com/tada5hi/rapiq/compare/core-v2.5.0...core-v2.5.1) (2026-11-23)


### Bug Fixes

* **core:** gate array operator interiors and targets through the schema policy ([#1007](https://github.com/tada5hi/rapiq/issues/1007)) ([14b1284](https://github.com/tada5hi/rapiq/commit/14b128410d141f3af50b73a6ce07612c66c315ae)), closes [#1005](https://github.com/tada5hi/rapiq/issues/1005)

## [2.5.0](https://github.com/tada5hi/rapiq/compare/core-v2.4.1...core-v2.5.0) (2026-11-21)


### Features

* **core:** add helpers to read and replace a required equal value ([#998](https://github.com/tada5hi/rapiq/issues/998)) ([230589e](https://github.com/tada5hi/rapiq/commit/230589e9a79d53ff037f31c994ef6eec28cb735f))
* **core:** gate relation filters and sorts by the schema's allowed relations ([#1003](https://github.com/tada5hi/rapiq/issues/1003)) ([2d10824](https://github.com/tada5hi/rapiq/commit/2d108244150ee119d5bb04f33d70ccd2cf6ea653))

## [2.4.1](https://github.com/tada5hi/rapiq/compare/core-v2.4.0...core-v2.4.1) (2026-11-11)


### Miscellaneous Chores

* **core:** Synchronize rapiq versions

## [2.4.0](https://github.com/tada5hi/rapiq/compare/core-v2.3.0...core-v2.4.0) (2026-09-23)


### Features

* **core:** add groups and aggregates query parameters ([#945](https://github.com/tada5hi/rapiq/issues/945)) ([56c05a2](https://github.com/tada5hi/rapiq/commit/56c05a275c0800d14e01122659b7bc890ccac159))
* lower groups and aggregates in the memory, sql and typeorm adapters ([#947](https://github.com/tada5hi/rapiq/issues/947)) ([eebb88c](https://github.com/tada5hi/rapiq/commit/eebb88ce9aec2b4110f18f59335c9dce654d15de))
* parse and transport groups and aggregates ([#946](https://github.com/tada5hi/rapiq/issues/946)) ([f5f2b8f](https://github.com/tada5hi/rapiq/commit/f5f2b8f20a19d93a2eb38faf3a3ca735c180d32e))


### Bug Fixes

* harden grouped queries (group keys, paging order, validate hooks, typeorm EXISTS) ([#952](https://github.com/tada5hi/rapiq/issues/952)) ([ab806b3](https://github.com/tada5hi/rapiq/commit/ab806b3aa3c74b56d7b5ce6ea63a7fdb82f82e25))

## [2.3.0](https://github.com/tada5hi/rapiq/compare/core-v2.2.0...core-v2.3.0) (2026-09-22)


### Features

* **adapter-sql:** render anchored operators as LIKE on every dialect ([#937](https://github.com/tada5hi/rapiq/issues/937)) ([082e914](https://github.com/tada5hi/rapiq/commit/082e914081c05ea0aaf401eff8ea11fe64b58b00)), closes [#934](https://github.com/tada5hi/rapiq/issues/934)


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 21 updates ([#933](https://github.com/tada5hi/rapiq/issues/933)) ([9bfc9d0](https://github.com/tada5hi/rapiq/commit/9bfc9d0fe4a9f2146562555d78f1e7e8e9aa5e28))
* read date filter operands as instants in every adapter ([#943](https://github.com/tada5hi/rapiq/issues/943)) ([f38cb26](https://github.com/tada5hi/rapiq/commit/f38cb26696ffa9de1ee1344b06898bb1a11ff5d5))
* reject unsafe integers in size and pagination guards ([ae7e1ed](https://github.com/tada5hi/rapiq/commit/ae7e1edc79a6a7ccc969ad91b16e1b02e3398857))

## [2.2.0](https://github.com/tada5hi/rapiq/compare/core-v2.1.0...core-v2.2.0) (2026-08-16)


### Features

* call-time throwOnFailure override, mod as a dialect capability, structured feature tag ([#912](https://github.com/tada5hi/rapiq/issues/912)) ([cac568a](https://github.com/tada5hi/rapiq/commit/cac568ab04c25ad4ccce3e509c462e8319f4047a))


### Bug Fixes

* **core:** restamp sub-schemas when a schema name is reassigned ([#910](https://github.com/tada5hi/rapiq/issues/910)) ([fe54eb0](https://github.com/tada5hi/rapiq/commit/fe54eb0cce2575fc4abf042e6567cbc9151ffa74))

## [2.1.0](https://github.com/tada5hi/rapiq/compare/core-v2.0.0...core-v2.1.0) (2026-08-12)


### Features

* **adapter-typeorm:** assert schema indexes against entity metadata ([#902](https://github.com/tada5hi/rapiq/issues/902)) ([cfd1c80](https://github.com/tada5hi/rapiq/commit/cfd1c8069bf407d3d72187d6058ea08aa9ce4a8c)), closes [#898](https://github.com/tada5hi/rapiq/issues/898)
* **core:** enumerate registered schemas via SchemaRegistry.getAll() ([#907](https://github.com/tada5hi/rapiq/issues/907)) ([bcd559d](https://github.com/tada5hi/rapiq/commit/bcd559dab6351f06d41d443951235db04d84cf15)), closes [#904](https://github.com/tada5hi/rapiq/issues/904)

## [2.0.0](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.20...core-v2.0.0) (2026-08-11)


### Miscellaneous Chores

* release 2.0.0 ([f71d633](https://github.com/tada5hi/rapiq/commit/f71d633c43031d9f1b6134ebe5775c74ad8b59f3))

## [2.0.0-beta.20](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.19...core-v2.0.0-beta.20) (2026-08-10)


### ⚠ BREAKING CHANGES

* a pagination key containing a __proto__, constructor or prototype segment now raises a typed ParseError instead of being ignored.

### Features

* schema index declarations (indexed filters and sort) ([#895](https://github.com/tada5hi/rapiq/issues/895)) ([121e6cd](https://github.com/tada5hi/rapiq/commit/121e6cdbf73b903f6767b3be3b81f4640481639d))


### Bug Fixes

* close pre-GA decode-hardening gaps ([#893](https://github.com/tada5hi/rapiq/issues/893)) ([883ac09](https://github.com/tada5hi/rapiq/commit/883ac094fa7c61f77b914ff22db15026e81a41cd))

## [2.0.0-beta.19](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.18...core-v2.0.0-beta.19) (2026-08-07)


### ⚠ BREAKING CHANGES

* **core:** `Filters.merge()` and `mergeQueries()` compose filters as an ordered logical AND. Same-field conditions are no longer replaced by the receiver, they are retained as conjuncts, so two `eq` conditions on one field now select nothing instead of the receiver's value. Replace transient UI state before building the query, or select the current `IFilters` node and pass only that to `defineQuery`.

### Bug Fixes

* **core:** make query filter merges conjunctive ([#890](https://github.com/tada5hi/rapiq/issues/890)) ([489c9c0](https://github.com/tada5hi/rapiq/commit/489c9c0e4f99b8fc1465418b01fb48f52e96de81))

## [2.0.0-beta.18](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.17...core-v2.0.0-beta.18) (2026-08-06)


### ⚠ BREAKING CHANGES

* **core:** ICondition implementations must provide immutable seal() behavior; the optional Condition base is now abstract.

### Bug Fixes

* **core:** make condition composition extensible ([#887](https://github.com/tada5hi/rapiq/issues/887)) ([f4627b8](https://github.com/tada5hi/rapiq/commit/f4627b89532c24ec65617596da6b29ab6ebe7fa3))

## [2.0.0-beta.17](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.16...core-v2.0.0-beta.17) (2026-08-05)


### ⚠ BREAKING CHANGES

* a key path containing a `__proto__`, `constructor` or `prototype` segment now raises a typed ParseError instead of being accepted.

### Bug Fixes

* close the pre-GA release blockers ([#883](https://github.com/tada5hi/rapiq/issues/883)) ([e652be7](https://github.com/tada5hi/rapiq/commit/e652be70385495e7c287375074f6227e305e4094))

## [2.0.0-beta.16](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.15...core-v2.0.0-beta.16) (2026-08-04)


### ⚠ BREAKING CHANGES

* **core:** carry filter displaceability explicitly ([#876](https://github.com/tada5hi/rapiq/issues/876))

### Features

* **core:** carry filter displaceability explicitly ([#876](https://github.com/tada5hi/rapiq/issues/876)) ([5143ef9](https://github.com/tada5hi/rapiq/commit/5143ef96bafc1211a5c3f364725bd25d5bc911e3))

## [2.0.0-beta.15](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.14...core-v2.0.0-beta.15) (2026-08-03)


### ⚠ BREAKING CHANGES

* and()/or() on an empty receiver wrap the injected conditions in a nested group instead of adopting them directly; a replace-merge against such a tree now throws FILTERS_NOT_FLAT.

### Bug Fixes

* close the pre-GA audit gaps in code and docs ([#871](https://github.com/tada5hi/rapiq/issues/871)) ([72923b0](https://github.com/tada5hi/rapiq/commit/72923b08aa8050a4c5a425d2b891d1f84fc67083))
* **deps:** bump pathtrace from 2.2.2 to 2.2.3 in the minorandpatch group ([#872](https://github.com/tada5hi/rapiq/issues/872)) ([81eb139](https://github.com/tada5hi/rapiq/commit/81eb139c5b94c00b43b1342251fb8e99e0bef91d))

## [2.0.0-beta.14](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.13...core-v2.0.0-beta.14) (2026-08-02)


### ⚠ BREAKING CHANGES

* **core:** IFilterVisitor declares only visitFilter. Implement IPlanInterpreter over planCondition for per-operator behavior.
* select the execution mode by calling parse() or parseAsync(), not via an options flag.

### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 6 updates ([#864](https://github.com/tada5hi/rapiq/issues/864)) ([4c37203](https://github.com/tada5hi/rapiq/commit/4c372030c5031388f322f56a2ac7982cb7cbe2a7))


### Miscellaneous Chores

* pre-GA cleanup sweep ([#866](https://github.com/tada5hi/rapiq/issues/866)) ([f4e7b68](https://github.com/tada5hi/rapiq/commit/f4e7b68e32ebae902e1a742a09f57606c1b84f5c))


### Code Refactoring

* **core:** remove the per-operator IFilterVisitor methods ([#867](https://github.com/tada5hi/rapiq/issues/867)) ([2327da2](https://github.com/tada5hi/rapiq/commit/2327da21ba28593d5ea3220bc41188160b32749b))

## [2.0.0-beta.13](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.12...core-v2.0.0-beta.13) (2026-07-28)


### ⚠ BREAKING CHANGES

* @rapiq/sql, @rapiq/typeorm, @rapiq/prisma and @rapiq/memory are now published as @rapiq/adapter-sql, @rapiq/adapter-typeorm, @rapiq/adapter-prisma and @rapiq/adapter-memory.

### Code Refactoring

* prefix backend packages with adapter- ([#858](https://github.com/tada5hi/rapiq/issues/858)) ([1f43ad4](https://github.com/tada5hi/rapiq/commit/1f43ad4b52dcea413e2004d8d17d4a09afcd2d02))

## [2.0.0-beta.12](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.11...core-v2.0.0-beta.12) (2026-07-28)


### Features

* widen the filters validate hook to return any condition ([#856](https://github.com/tada5hi/rapiq/issues/856)) ([a54dba5](https://github.com/tada5hi/rapiq/commit/a54dba51ef43d88099004815c35600bad199455c))


### Bug Fixes

* **core:** refuse a fields merge that would discard a visibility gate ([#854](https://github.com/tada5hi/rapiq/issues/854)) ([9874d2d](https://github.com/tada5hi/rapiq/commit/9874d2d6e7f827425dabc7bdb90800a72054abb5))

## [2.0.0-beta.11](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.10...core-v2.0.0-beta.11) (2026-07-27)


### Features

* **core:** add schema describe() serialization API ([#851](https://github.com/tada5hi/rapiq/issues/851)) ([5415acb](https://github.com/tada5hi/rapiq/commit/5415acbfcf22e0ef16bfca6078f1afde0805886b))

## [2.0.0-beta.10](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.9...core-v2.0.0-beta.10) (2026-07-26)


### Features

* condition-returning and batched key validation hooks ([#830](https://github.com/tada5hi/rapiq/issues/830)) ([#837](https://github.com/tada5hi/rapiq/issues/837)) ([ceda0b4](https://github.com/tada5hi/rapiq/commit/ceda0b4f6ef51f2ac1f68b17da1fa7f635d44532))
* **prisma:** add prisma adapter ([#838](https://github.com/tada5hi/rapiq/issues/838)) ([83c9c94](https://github.com/tada5hi/rapiq/commit/83c9c94db1d178b17798c9b106f99cdf027cfb65))

## [2.0.0-beta.9](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.8...core-v2.0.0-beta.9) (2026-07-24)


### Miscellaneous Chores

* **core:** Synchronize rapiq versions

## [2.0.0-beta.8](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.7...core-v2.0.0-beta.8) (2026-07-24)


### Bug Fixes

* **core:** allow concrete-typed json columns in the fields build input ([#826](https://github.com/tada5hi/rapiq/issues/826)) ([#827](https://github.com/tada5hi/rapiq/issues/827)) ([39ee80b](https://github.com/tada5hi/rapiq/commit/39ee80b39df0cc3c78fd2d898a5ce8f8aec3c928))
* **core:** stop filters build-input re-enumerating nested dotted paths ([#821](https://github.com/tada5hi/rapiq/issues/821)) ([#822](https://github.com/tada5hi/rapiq/issues/822)) ([ba4356e](https://github.com/tada5hi/rapiq/commit/ba4356ec98e8d59aa29b523d5321ddc2b88bfa63))
* **typeorm:** hydrate included relations & allow json columns in fields ([#824](https://github.com/tada5hi/rapiq/issues/824)) ([#825](https://github.com/tada5hi/rapiq/issues/825)) ([6552d51](https://github.com/tada5hi/rapiq/commit/6552d518a755f27c0a3508e237a161050be67074))

## [2.0.0-beta.7](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.6...core-v2.0.0-beta.7) (2026-07-22)


### Features

* **core:** authorize relation paths traversed by filters/fields/sort ([#815](https://github.com/tada5hi/rapiq/issues/815)) ([#816](https://github.com/tada5hi/rapiq/issues/816)) ([1f98ff3](https://github.com/tada5hi/rapiq/commit/1f98ff3f577eb702d1b55ee6e7b3a3a166d5c44a))

## [2.0.0-beta.6](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.5...core-v2.0.0-beta.6) (2026-07-21)


### Features

* first-class not() negation in the public condition IR ([#812](https://github.com/tada5hi/rapiq/issues/812)) ([d63e0a3](https://github.com/tada5hi/rapiq/commit/d63e0a33776e6d9ad8a8a16fde9423a6ad0ff3b5)), closes [#811](https://github.com/tada5hi/rapiq/issues/811)

## [2.0.0-beta.5](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.4...core-v2.0.0-beta.5) (2026-07-21)


### Features

* **core:** request-context threading & per-parameter schema validate hooks ([#807](https://github.com/tada5hi/rapiq/issues/807)) ([605993c](https://github.com/tada5hi/rapiq/commit/605993c8a5ef120e1a0c931eba88971ca3ee052f))

## [2.0.0-beta.4](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.3...core-v2.0.0-beta.4) (2026-07-20)


### Features

* **typeorm:** add assertSchemaMatchesEntity validation helper ([#805](https://github.com/tada5hi/rapiq/issues/805)) ([7600255](https://github.com/tada5hi/rapiq/commit/7600255849e822de10e72b431912b69938c22774)), closes [#800](https://github.com/tada5hi/rapiq/issues/800)

## [2.0.0-beta.3](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.2...core-v2.0.0-beta.3) (2026-07-20)


### Bug Fixes

* **core:** restore index-signature relation keys & thread build-input DEPTH ([#793](https://github.com/tada5hi/rapiq/issues/793)) ([ccef05d](https://github.com/tada5hi/rapiq/commit/ccef05d36519cecb16b926879226a25d0529d657)), closes [#790](https://github.com/tada5hi/rapiq/issues/790)

## [2.0.0-beta.2](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.1...core-v2.0.0-beta.2) (2026-07-20)


### Features

* **core:** export AST node guard family ([#784](https://github.com/tada5hi/rapiq/issues/784)) ([001a24a](https://github.com/tada5hi/rapiq/commit/001a24a1ed9ed467e8bdce9d3a6383514c12d861)), closes [#774](https://github.com/tada5hi/rapiq/issues/774)
* **core:** forward DEPTH generic through QueryBuildInput ([#783](https://github.com/tada5hi/rapiq/issues/783)) ([d621977](https://github.com/tada5hi/rapiq/commit/d621977a065dfaf3a5582d59674578415aca6191)), closes [#776](https://github.com/tada5hi/rapiq/issues/776)
* **core:** widen schema key types for nullable relations and JSON columns ([#785](https://github.com/tada5hi/rapiq/issues/785)) ([afe2338](https://github.com/tada5hi/rapiq/commit/afe2338888aee658750552378c36f6924a0efb45)), closes [#777](https://github.com/tada5hi/rapiq/issues/777)
* first-class parameter masking for parse and decode ([#786](https://github.com/tada5hi/rapiq/issues/786)) ([5a0c8ca](https://github.com/tada5hi/rapiq/commit/5a0c8ca7e41f282ad4594616968db3d0292889d6)), closes [#778](https://github.com/tada5hi/rapiq/issues/778)

## [2.0.0-beta.1](https://github.com/tada5hi/rapiq/compare/core-v2.0.0-beta.0...core-v2.0.0-beta.1) (2026-07-19)


### Miscellaneous Chores

* **core:** Synchronize rapiq versions

## [2.0.0-beta.0](https://github.com/tada5hi/rapiq/compare/core-v1.0.0...core-v2.0.0-beta.0) (2026-07-17)


### ⚠ BREAKING CHANGES

* every elemMatch node now opens its own quantifier scope in @rapiq/memory - two elemMatches on one field (or an elemMatch beside a dotted sibling) bind independent elements (mongo semantics) instead of sharing one binding. $-prefixed keys are no longer accepted as field names in the build-layer filters object grammar. In the expression filter dialect, elemMatch is now a reserved keyword and $-prefixed words are reserved markers, so fields with these names no longer tokenize.
* the filters Validator type returns MaybeAsync<IFilter | undefined> (no void); relation aliases longer than 63 characters gain a hash suffix; TypeORM filter parameters are named rapiq_<n>_<i> instead of positional 0, 1, ...
* relation aliases now use length-prefixed path segments to avoid collisions.
* eq/ne/in/nin match strings case-insensitively on every adapter; previously case behavior followed the database collation (case-sensitive on postgres/sqlite/oracle and in @rapiq/memory).
* **core:** the parameter node interfaces (IFields, IFilters, IPagination, IRelations, ISorts) gained merge (and, or on IFilters) methods; custom implementations must provide them. QueryBuilder is deprecated in favor of defineQuery.
* **core:** schema defaults now apply in composite parsing even when a parameter is absent from the input; URLDecoder performs schema validation when constructed with a registry.
* **sql:** null filter values now emit IS NULL predicates instead of bound parameters; the mssql preset no longer throws for anchored string operators and throws AdapterError (not Error) for regex.
* **core:** the five Base*Parser classes, IInterpreter and several utils are no longer exported from @rapiq/core; sort relation failures throw SortParseError; disallowed filter/relations keys throw keyNotPermitted (ErrorCode.KEY_NOT_ALLOWED).
* package rapiq renamed

### Features

* add ITSELF self-reference marker for element-level $elemMatch and $all ([#770](https://github.com/tada5hi/rapiq/issues/770)) ([e1d5c4c](https://github.com/tada5hi/rapiq/commit/e1d5c4c0f4c94bcde359aa92cc118cd773641c03))
* add missing encoder/decoder capabilities + missing tests ([#699](https://github.com/tada5hi/rapiq/issues/699)) ([9f2e69f](https://github.com/tada5hi/rapiq/commit/9f2e69f71cd5a26a0e313f62077dc229bf72463b))
* add size array-length filter operator ([#771](https://github.com/tada5hi/rapiq/issues/771)) ([013bf06](https://github.com/tada5hi/rapiq/commit/013bf06be06d1aef808f50e9a5dc922ab36f75ab))
* case-insensitive string equality with per-field opt-out ([#762](https://github.com/tada5hi/rapiq/issues/762)) ([5821c59](https://github.com/tada5hi/rapiq/commit/5821c593497a5c779d72dd0b4494cc36991284b1))
* codec completion — round-trip subset law, expression url codec & registry ([#748](https://github.com/tada5hi/rapiq/issues/748)) ([42fc558](https://github.com/tada5hi/rapiq/commit/42fc5588975fcd5d5f82ed880b00310e64834e25))
* **core:** opt-in strict mode rejecting parameters without an allow-list ([#746](https://github.com/tada5hi/rapiq/issues/746)) ([0dc6d21](https://github.com/tada5hi/rapiq/commit/0dc6d21e5cb369889b160f77ab5ba06e8cf548b2))
* **core:** ResolutionScope resolution engine + public API cleanup ([#739](https://github.com/tada5hi/rapiq/issues/739)) ([1f76c4a](https://github.com/tada5hi/rapiq/commit/1f76c4a0eeb544d4656ef8a06e59282b9eb6d6da))
* **core:** shared parser orchestration, unified defaults, codec boundary decode ([#745](https://github.com/tada5hi/rapiq/issues/745)) ([56c6f34](https://github.com/tada5hi/rapiq/commit/56c6f34037bfbe899a4b5baff2920afb0e2fff14))
* **core:** typed build layer, condition helpers & query merge ([#747](https://github.com/tada5hi/rapiq/issues/747)) ([fd2fae7](https://github.com/tada5hi/rapiq/commit/fd2fae7d5b9611b0ff4633fa179dc527d98312aa))
* **core:** typed SchemaError for schema registry failures ([#761](https://github.com/tada5hi/rapiq/issues/761)) ([3de1d6a](https://github.com/tada5hi/rapiq/commit/3de1d6a310febf0a88af516478829746bd28dd43))
* enhance typing with interfaces and lesser coupling ([#700](https://github.com/tada5hi/rapiq/issues/700)) ([60f00b5](https://github.com/tada5hi/rapiq/commit/60f00b5b229ec129b788458ea04f7b9b4896e0bc))
* **parser-mongo:** mongodb query parser dialect ([#751](https://github.com/tada5hi/rapiq/issues/751)) ([d96711b](https://github.com/tada5hi/rapiq/commit/d96711b4d1d482761433cc879220c3a51ce88474))
* **sql:** fragment assembly, null semantics, MSSQL LIKE fallback, typed adapter errors ([#741](https://github.com/tada5hi/rapiq/issues/741)) ([7a5e439](https://github.com/tada5hi/rapiq/commit/7a5e4391b6de2eace89d0103f48c4fd128f2a1d4))


### Bug Fixes

* compound wrapping, anchored regex patterns, empty IN lists, sqlite preset ([#742](https://github.com/tada5hi/rapiq/issues/742)) ([6be65b4](https://github.com/tada5hi/rapiq/commit/6be65b4295d977a67047ee9203b6087a1ab2e9e7))
* **core:** correct isFilters discrimination and relation extract; add core test baseline ([#728](https://github.com/tada5hi/rapiq/issues/728)) ([4513b7d](https://github.com/tada5hi/rapiq/commit/4513b7d99a0c014e6d6322a9575ece3b5607ae86))
* **deps:** bump pathtrace in the majorprod group across 1 directory ([#733](https://github.com/tada5hi/rapiq/issues/733)) ([4a619e8](https://github.com/tada5hi/rapiq/commit/4a619e8da8b5210206f347983c30274c5a33196d))
* harden filter validation and adapter state preservation ([#766](https://github.com/tada5hi/rapiq/issues/766)) ([97e11d4](https://github.com/tada5hi/rapiq/commit/97e11d450e8596d6a90869d30453f363add82bb9))
* harden v2 beta release ([#763](https://github.com/tada5hi/rapiq/issues/763)) ([51a906a](https://github.com/tada5hi/rapiq/commit/51a906aa1e5d9e8e4bd1e4dc0f9fce8ec4aaddeb))
* make query properties non optional ([8115b8f](https://github.com/tada5hi/rapiq/commit/8115b8f2fe4db46ed5c380f2b0179a624fe7fafb))
* make query properties readonly ([42c6ba5](https://github.com/tada5hi/rapiq/commit/42c6ba56d5baaa1091ad406d9cfd8fb3195ecb4d))


### Code Refactoring

* rename rapiq package to @rapiq/core ([#694](https://github.com/tada5hi/rapiq/issues/694)) ([89ffc31](https://github.com/tada5hi/rapiq/commit/89ffc31b8a31286213de5a890199d88fbe160313))
