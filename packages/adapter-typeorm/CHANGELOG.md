# Changelog

## [2.12.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.11.0...adapter-typeorm-v2.12.0) (2026-12-14)


### Miscellaneous Chores

* **adapter-typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
    * @rapiq/parser-simple bumped from ^2.11.0 to ^2.12.0
    * @rapiq/adapter-sql bumped from ^2.11.0 to ^2.12.0
  * peerDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
    * @rapiq/adapter-kit bumped from ^0.1.5 to ^0.1.6
    * @rapiq/adapter-memory bumped from ^2.11.0 to ^2.12.0
    * @rapiq/adapter-sql bumped from ^2.11.0 to ^2.12.0

## [2.11.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.10.0...adapter-typeorm-v2.11.0) (2026-12-11)


### Miscellaneous Chores

* **adapter-typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
    * @rapiq/parser-simple bumped from ^2.10.0 to ^2.11.0
    * @rapiq/adapter-sql bumped from ^2.10.0 to ^2.11.0
  * peerDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
    * @rapiq/adapter-kit bumped from ^0.1.4 to ^0.1.5
    * @rapiq/adapter-memory bumped from ^2.10.0 to ^2.11.0
    * @rapiq/adapter-sql bumped from ^2.10.0 to ^2.11.0

## [2.10.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.9.0...adapter-typeorm-v2.10.0) (2026-12-11)


### Features

* **core:** add a bigint field type ([#1115](https://github.com/tada5hi/rapiq/issues/1115)) ([398f7bf](https://github.com/tada5hi/rapiq/commit/398f7bfb61ec7378cb6e17470e0fb507eba246bc))
* declare a type per schema field and cast filter values by it ([#1113](https://github.com/tada5hi/rapiq/issues/1113)) ([3fa93ea](https://github.com/tada5hi/rapiq/commit/3fa93eaeb9e2a1ddafd426f202654b031d6ff2ff))
* describe field types as openapi-style type and format ([#1116](https://github.com/tada5hi/rapiq/issues/1116)) ([4396a1e](https://github.com/tada5hi/rapiq/commit/4396a1e831e599ddb934743a35daa1dcaf3e5e90))


### Bug Fixes

* harden field types and json/timestamp binding before the 2.10 release ([#1117](https://github.com/tada5hi/rapiq/issues/1117)) ([11be10f](https://github.com/tada5hi/rapiq/commit/11be10f5791d99313b26412bc923fcdb4075aaaa))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.9.0 to ^2.10.0
    * @rapiq/parser-simple bumped from ^2.9.0 to ^2.10.0
    * @rapiq/adapter-sql bumped from ^2.9.0 to ^2.10.0
  * peerDependencies
    * @rapiq/core bumped from ^2.9.0 to ^2.10.0
    * @rapiq/adapter-kit bumped from ^0.1.3 to ^0.1.4
    * @rapiq/adapter-memory bumped from ^2.9.0 to ^2.10.0
    * @rapiq/adapter-sql bumped from ^2.9.0 to ^2.10.0

## [2.9.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.8.1...adapter-typeorm-v2.9.0) (2026-12-08)


### Features

* **adapter-kit:** let a key-value encode return several operands ([#1104](https://github.com/tada5hi/rapiq/issues/1104)) ([fcbd35d](https://github.com/tada5hi/rapiq/commit/fcbd35dae2ea013ba994c44e5af068cfdde1c3b2))
* **adapter-kit:** let a key-value source filter on a separate column, without case folding ([#1103](https://github.com/tada5hi/rapiq/issues/1103)) ([dbe5cf4](https://github.com/tada5hi/rapiq/commit/dbe5cf4d04d3c9e5b75a4ad4cb8e8f5c5aff8bea))
* **adapter-sql:** let a fields adapter resolve column names like filters and sorts ([#1096](https://github.com/tada5hi/rapiq/issues/1096)) ([158f665](https://github.com/tada5hi/rapiq/commit/158f6650a1174b941373667880e3cd94d44db2b3))
* **core:** let a schema name the columns every read fetches ([#1108](https://github.com/tada5hi/rapiq/issues/1108)) ([3d012c8](https://github.com/tada5hi/rapiq/commit/3d012c836f0d946888ebf87f3cf5b1917c61d54c))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0
    * @rapiq/parser-simple bumped from ^2.8.1 to ^2.9.0
    * @rapiq/adapter-sql bumped from ^2.8.1 to ^2.9.0
  * peerDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0
    * @rapiq/adapter-kit bumped from ^0.1.2 to ^0.1.3
    * @rapiq/adapter-memory bumped from ^2.8.1 to ^2.9.0
    * @rapiq/adapter-sql bumped from ^2.8.1 to ^2.9.0

## [2.8.1](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.8.0...adapter-typeorm-v2.8.1) (2026-12-07)


### Miscellaneous Chores

* **adapter-typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
    * @rapiq/parser-simple bumped from ^2.8.0 to ^2.8.1
    * @rapiq/adapter-sql bumped from ^2.8.0 to ^2.8.1
  * peerDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
    * @rapiq/adapter-kit bumped from ^0.1.1 to ^0.1.2
    * @rapiq/adapter-memory bumped from ^2.8.0 to ^2.8.1
    * @rapiq/adapter-sql bumped from ^2.8.0 to ^2.8.1

## [2.8.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.7.0...adapter-typeorm-v2.8.0) (2026-12-07)


### Features

* let an index entry name a key a key resolver serves ([#1087](https://github.com/tada5hi/rapiq/issues/1087)) ([06db1dc](https://github.com/tada5hi/rapiq/commit/06db1dc1c1c7a8e888e0e943f32838b44a34fc85))


### Bug Fixes

* **adapter-typeorm:** drop a paging projection a continued whole select repeats ([a0f8a28](https://github.com/tada5hi/rapiq/commit/a0f8a2858c5346ea0e0590f79057cefd55fcc25c))
* **adapter-typeorm:** keep the relations of a continued read hydrated ([#1090](https://github.com/tada5hi/rapiq/issues/1090)) ([5bde92f](https://github.com/tada5hi/rapiq/commit/5bde92f9733f7c75ddd6677b5910abcf9903e67f))
* read a relation a field names whole alike in every adapter ([#1084](https://github.com/tada5hi/rapiq/issues/1084)) ([16b312a](https://github.com/tada5hi/rapiq/commit/16b312a0e96efaaed53f6e198fd7494faa076e03))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
    * @rapiq/parser-simple bumped from ^2.7.0 to ^2.8.0
    * @rapiq/adapter-sql bumped from ^2.7.0 to ^2.8.0
  * peerDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
    * @rapiq/adapter-kit bumped from ^0.1.0 to ^0.1.1
    * @rapiq/adapter-memory bumped from ^2.7.0 to ^2.8.0
    * @rapiq/adapter-sql bumped from ^2.7.0 to ^2.8.0

## [2.7.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.6.0...adapter-typeorm-v2.7.0) (2026-12-06)


### Features

* **adapter-memory:** resolve keys through key resolvers in adapter-memory, adapter-prisma and adapter-drizzle ([#1058](https://github.com/tada5hi/rapiq/issues/1058)) ([34ef5ec](https://github.com/tada5hi/rapiq/commit/34ef5eca4980becbc3974213d3a90f5b507bd911))
* **adapter-sql:** resolve keys through key resolvers in adapter-sql and adapter-typeorm ([#1056](https://github.com/tada5hi/rapiq/issues/1056)) ([a81f643](https://github.com/tada5hi/rapiq/commit/a81f6436081072b43b88308ccefb32fbc1b5a30c))
* add findMany and findManyAndCount runners to the typeorm, prisma and drizzle adapters ([#1070](https://github.com/tada5hi/rapiq/issues/1070)) ([7e5aff9](https://github.com/tada5hi/rapiq/commit/7e5aff9490e28ed6f3e01c89720d2f5843b56e9e))
* declare portable key resolvers on the schema and filter them through conditions ([#1078](https://github.com/tada5hi/rapiq/issues/1078)) ([625ae77](https://github.com/tada5hi/rapiq/commit/625ae7791b26856cb6d34d9700a2aee11638c0b6))
* let a key load reference several columns and fetch on every adapter ([#1076](https://github.com/tada5hi/rapiq/issues/1076)) ([dddb246](https://github.com/tada5hi/rapiq/commit/dddb246a31a946a4bba29024fc094d9a8f5f6efd))
* let key resolvers serve any source ([#1073](https://github.com/tada5hi/rapiq/issues/1073)) ([a682353](https://github.com/tada5hi/rapiq/commit/a68235322b5ff5a728e5096c24ed3084430fad33))
* register key resolvers by schema and read keys relative to it ([#1077](https://github.com/tada5hi/rapiq/issues/1077)) ([6829a51](https://github.com/tada5hi/rapiq/commit/6829a510a9f472bfd590458c265396a6750de52e))


### Bug Fixes

* **adapter-typeorm:** project the primary key and sort columns for joined pagination ([#1041](https://github.com/tada5hi/rapiq/issues/1041)) ([139ca4c](https://github.com/tada5hi/rapiq/commit/139ca4c329e44eb0570fe4361c19914e4cc74f60))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0
    * @rapiq/parser-simple bumped from ^2.6.0 to ^2.7.0
    * @rapiq/adapter-sql bumped from ^2.6.0 to ^2.7.0
  * peerDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0
    * @rapiq/adapter-kit bumped from ^2.6.0 to ^0.1.0
    * @rapiq/adapter-memory bumped from ^2.6.0 to ^2.7.0
    * @rapiq/adapter-sql bumped from ^2.6.0 to ^2.7.0

## [2.6.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.5.1...adapter-typeorm-v2.6.0) (2026-12-04)


### Features

* allow dashes, colons and a leading digit in key-value keys ([82dc620](https://github.com/tada5hi/rapiq/commit/82dc620fefb7f2b59c10f3d1ab0297d515db0141)), closes [#1036](https://github.com/tada5hi/rapiq/issues/1036)
* keyed relations over key-value side tables ([#1016](https://github.com/tada5hi/rapiq/issues/1016)) ([580b469](https://github.com/tada5hi/rapiq/commit/580b469d17661a3410a18bd64f9af4c365cc0435))
* serve fields from key-value side tables ([#1013](https://github.com/tada5hi/rapiq/issues/1013)) ([370f7e0](https://github.com/tada5hi/rapiq/commit/370f7e043872f4ee6ffb09d605899f330b5770aa))


### Bug Fixes

* close config footguns and small gate bugs from the audit ([#1024](https://github.com/tada5hi/rapiq/issues/1024)) ([7f8d839](https://github.com/tada5hi/rapiq/commit/7f8d839179f96dd09bec35583b52ed3fe558c425)), closes [#1019](https://github.com/tada5hi/rapiq/issues/1019)
* close schema gate gaps in array interiors, keyed names, implicit fields and kv nulls ([#1020](https://github.com/tada5hi/rapiq/issues/1020)) ([25d4592](https://github.com/tada5hi/rapiq/commit/25d45922dbae0fa2de5f6a6e113a88d7e0d30aca))
* close the remaining audit follow-ups from [#1019](https://github.com/tada5hi/rapiq/issues/1019) ([#1026](https://github.com/tada5hi/rapiq/issues/1026)) ([bc0a459](https://github.com/tada5hi/rapiq/commit/bc0a459cea908509427eddd60baf5023d0f81a32))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0
    * @rapiq/parser-simple bumped from ^2.5.1 to ^2.6.0
    * @rapiq/adapter-sql bumped from ^2.5.1 to ^2.6.0
  * peerDependencies
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0
    * @rapiq/adapter-memory bumped from ^2.5.1 to ^2.6.0
    * @rapiq/adapter-sql bumped from ^2.5.1 to ^2.6.0

## [2.5.1](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.5.0...adapter-typeorm-v2.5.1) (2026-11-23)


### Bug Fixes

* **adapter-typeorm:** render to-many filters as EXISTS so includes stay complete ([#1008](https://github.com/tada5hi/rapiq/issues/1008)) ([d51b0ba](https://github.com/tada5hi/rapiq/commit/d51b0ba4d59667dc9db46e661f7bb84d2dcbb572))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1
    * @rapiq/parser-simple bumped from ^2.5.0 to ^2.5.1
    * @rapiq/adapter-sql bumped from ^2.5.0 to ^2.5.1
  * peerDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1
    * @rapiq/adapter-memory bumped from ^2.5.0 to ^2.5.1
    * @rapiq/adapter-sql bumped from ^2.5.0 to ^2.5.1

## [2.5.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.4.1...adapter-typeorm-v2.5.0) (2026-11-21)


### Features

* **core:** gate relation filters and sorts by the schema's allowed relations ([#1003](https://github.com/tada5hi/rapiq/issues/1003)) ([2d10824](https://github.com/tada5hi/rapiq/commit/2d108244150ee119d5bb04f33d70ccd2cf6ea653))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0
    * @rapiq/parser-simple bumped from ^2.4.1 to ^2.5.0
    * @rapiq/adapter-sql bumped from ^2.4.1 to ^2.5.0
  * peerDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0
    * @rapiq/adapter-memory bumped from ^2.4.1 to ^2.5.0
    * @rapiq/adapter-sql bumped from ^2.4.1 to ^2.5.0

## [2.4.1](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.4.0...adapter-typeorm-v2.4.1) (2026-11-11)


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 6 updates ([#981](https://github.com/tada5hi/rapiq/issues/981)) ([42f8543](https://github.com/tada5hi/rapiq/commit/42f85434fd01eea32669db598a1bb6ae498b9bf5))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1
    * @rapiq/parser-simple bumped from ^2.4.0 to ^2.4.1
    * @rapiq/adapter-sql bumped from ^2.4.0 to ^2.4.1
  * peerDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1
    * @rapiq/adapter-memory bumped from ^2.4.0 to ^2.4.1
    * @rapiq/adapter-sql bumped from ^2.4.0 to ^2.4.1

## [2.4.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.3.0...adapter-typeorm-v2.4.0) (2026-09-23)


### Features

* lower groups and aggregates in the memory, sql and typeorm adapters ([#947](https://github.com/tada5hi/rapiq/issues/947)) ([eebb88c](https://github.com/tada5hi/rapiq/commit/eebb88ce9aec2b4110f18f59335c9dce654d15de))
* parse and transport groups and aggregates ([#946](https://github.com/tada5hi/rapiq/issues/946)) ([f5f2b8f](https://github.com/tada5hi/rapiq/commit/f5f2b8f20a19d93a2eb38faf3a3ca735c180d32e))


### Bug Fixes

* **adapter-typeorm:** refuse a non-uuid operand on a uuid column ([#951](https://github.com/tada5hi/rapiq/issues/951)) ([6600c41](https://github.com/tada5hi/rapiq/commit/6600c414ac50ca125f801cbe5161b87158a47da1))
* harden grouped queries (group keys, paging order, validate hooks, typeorm EXISTS) ([#952](https://github.com/tada5hi/rapiq/issues/952)) ([ab806b3](https://github.com/tada5hi/rapiq/commit/ab806b3aa3c74b56d7b5ce6ea63a7fdb82f82e25))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.3.0 to ^2.4.0
    * @rapiq/parser-simple bumped from ^2.3.0 to ^2.4.0
    * @rapiq/adapter-sql bumped from ^2.3.0 to ^2.4.0
  * peerDependencies
    * @rapiq/core bumped from ^2.3.0 to ^2.4.0
    * @rapiq/adapter-memory bumped from ^2.3.0 to ^2.4.0
    * @rapiq/adapter-sql bumped from ^2.3.0 to ^2.4.0

## [2.3.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.2.0...adapter-typeorm-v2.3.0) (2026-09-22)


### Features

* **adapter-sql:** render anchored operators as LIKE on every dialect ([#937](https://github.com/tada5hi/rapiq/issues/937)) ([082e914](https://github.com/tada5hi/rapiq/commit/082e914081c05ea0aaf401eff8ea11fe64b58b00)), closes [#934](https://github.com/tada5hi/rapiq/issues/934)


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 21 updates ([#933](https://github.com/tada5hi/rapiq/issues/933)) ([9bfc9d0](https://github.com/tada5hi/rapiq/commit/9bfc9d0fe4a9f2146562555d78f1e7e8e9aa5e28))
* preserve literal filter matching across adapters ([#944](https://github.com/tada5hi/rapiq/issues/944)) ([dd09a6e](https://github.com/tada5hi/rapiq/commit/dd09a6efd90c8a74bd4c24e8abc28e43efead406)), closes [#940](https://github.com/tada5hi/rapiq/issues/940) [#941](https://github.com/tada5hi/rapiq/issues/941) [#942](https://github.com/tada5hi/rapiq/issues/942)
* read date filter operands as instants in every adapter ([#943](https://github.com/tada5hi/rapiq/issues/943)) ([f38cb26](https://github.com/tada5hi/rapiq/commit/f38cb26696ffa9de1ee1344b06898bb1a11ff5d5))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.2.0 to ^2.3.0
    * @rapiq/parser-simple bumped from ^2.2.0 to ^2.3.0
    * @rapiq/adapter-sql bumped from ^2.2.0 to ^2.3.0
  * peerDependencies
    * @rapiq/core bumped from ^2.2.0 to ^2.3.0
    * @rapiq/adapter-memory bumped from ^2.2.0 to ^2.3.0
    * @rapiq/adapter-sql bumped from ^2.2.0 to ^2.3.0

## [2.2.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.1.0...adapter-typeorm-v2.2.0) (2026-08-16)


### Features

* call-time throwOnFailure override, mod as a dialect capability, structured feature tag ([#912](https://github.com/tada5hi/rapiq/issues/912)) ([cac568a](https://github.com/tada5hi/rapiq/commit/cac568ab04c25ad4ccce3e509c462e8319f4047a))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.1.0 to ^2.2.0
    * @rapiq/parser-simple bumped from ^2.1.0 to ^2.2.0
    * @rapiq/adapter-sql bumped from ^2.1.0 to ^2.2.0
  * peerDependencies
    * @rapiq/core bumped from ^2.1.0 to ^2.2.0
    * @rapiq/adapter-memory bumped from ^2.1.0 to ^2.2.0
    * @rapiq/adapter-sql bumped from ^2.1.0 to ^2.2.0

## [2.1.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0...adapter-typeorm-v2.1.0) (2026-08-12)


### Features

* **adapter-typeorm:** assert schema indexes against entity metadata ([#902](https://github.com/tada5hi/rapiq/issues/902)) ([cfd1c80](https://github.com/tada5hi/rapiq/commit/cfd1c8069bf407d3d72187d6058ea08aa9ce4a8c)), closes [#898](https://github.com/tada5hi/rapiq/issues/898)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0 to ^2.1.0
    * @rapiq/parser-simple bumped from ^2.0.0 to ^2.1.0
    * @rapiq/adapter-sql bumped from ^2.0.0 to ^2.1.0
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0 to ^2.1.0
    * @rapiq/adapter-memory bumped from ^2.0.0 to ^2.1.0
    * @rapiq/adapter-sql bumped from ^2.0.0 to ^2.1.0

## [2.0.0](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0-beta.20...adapter-typeorm-v2.0.0) (2026-08-11)


### Miscellaneous Chores

* release 2.0.0 ([f71d633](https://github.com/tada5hi/rapiq/commit/f71d633c43031d9f1b6134ebe5775c74ad8b59f3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.20 to ^2.0.0
    * @rapiq/parser-simple bumped from ^2.0.0-beta.20 to ^2.0.0
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.20 to ^2.0.0
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.20 to ^2.0.0
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.20 to ^2.0.0
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.20 to ^2.0.0

## [2.0.0-beta.20](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0-beta.19...adapter-typeorm-v2.0.0-beta.20) (2026-08-10)


### Miscellaneous Chores

* **adapter-typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20
    * @rapiq/parser-simple bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20

## [2.0.0-beta.19](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0-beta.18...adapter-typeorm-v2.0.0-beta.19) (2026-08-07)


### ⚠ BREAKING CHANGES

* **core:** `Filters.merge()` and `mergeQueries()` compose filters as an ordered logical AND. Same-field conditions are no longer replaced by the receiver, they are retained as conjuncts, so two `eq` conditions on one field now select nothing instead of the receiver's value. Replace transient UI state before building the query, or select the current `IFilters` node and pass only that to `defineQuery`.

### Bug Fixes

* **core:** make query filter merges conjunctive ([#890](https://github.com/tada5hi/rapiq/issues/890)) ([489c9c0](https://github.com/tada5hi/rapiq/commit/489c9c0e4f99b8fc1465418b01fb48f52e96de81))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19
    * @rapiq/parser-simple bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19

## [2.0.0-beta.18](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0-beta.17...adapter-typeorm-v2.0.0-beta.18) (2026-08-06)


### Miscellaneous Chores

* **adapter-typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18
    * @rapiq/parser-simple bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18

## [2.0.0-beta.17](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0-beta.16...adapter-typeorm-v2.0.0-beta.17) (2026-08-05)


### Miscellaneous Chores

* **adapter-typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17
    * @rapiq/parser-simple bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17

## [2.0.0-beta.16](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0-beta.15...adapter-typeorm-v2.0.0-beta.16) (2026-08-04)


### Miscellaneous Chores

* **adapter-typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16
    * @rapiq/parser-simple bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16

## [2.0.0-beta.15](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0-beta.14...adapter-typeorm-v2.0.0-beta.15) (2026-08-03)


### ⚠ BREAKING CHANGES

* and()/or() on an empty receiver wrap the injected conditions in a nested group instead of adopting them directly; a replace-merge against such a tree now throws FILTERS_NOT_FLAT.

### Bug Fixes

* close the pre-GA audit gaps in code and docs ([#871](https://github.com/tada5hi/rapiq/issues/871)) ([72923b0](https://github.com/tada5hi/rapiq/commit/72923b08aa8050a4c5a425d2b891d1f84fc67083))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15
    * @rapiq/parser-simple bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15

## [2.0.0-beta.14](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0-beta.13...adapter-typeorm-v2.0.0-beta.14) (2026-08-02)


### ⚠ BREAKING CHANGES

* pass caseSensitive directly in the execute options (sql/typeorm) and compileQuery/applyQuery options (memory); the visitor and filters wrappers are gone from those surfaces.
* select the execution mode by calling parse() or parseAsync(), not via an options flag.

### Bug Fixes

* **adapters:** cross-backend drift fixes from the architecture audit ([#865](https://github.com/tada5hi/rapiq/issues/865)) ([d54c80f](https://github.com/tada5hi/rapiq/commit/d54c80f52e6f7996e18e9666c85f67cb50986792))
* **deps:** bump the minorandpatch group across 1 directory with 6 updates ([#864](https://github.com/tada5hi/rapiq/issues/864)) ([4c37203](https://github.com/tada5hi/rapiq/commit/4c372030c5031388f322f56a2ac7982cb7cbe2a7))


### Miscellaneous Chores

* pre-GA cleanup sweep ([#866](https://github.com/tada5hi/rapiq/issues/866)) ([f4e7b68](https://github.com/tada5hi/rapiq/commit/f4e7b68e32ebae902e1a742a09f57606c1b84f5c))


### Code Refactoring

* move the caseSensitive option to the top level everywhere ([#868](https://github.com/tada5hi/rapiq/issues/868)) ([d72f517](https://github.com/tada5hi/rapiq/commit/d72f51725dc80f800016938f894247cf301c5a42))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14
    * @rapiq/parser-simple bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14

## [2.0.0-beta.13](https://github.com/tada5hi/rapiq/compare/adapter-typeorm-v2.0.0-beta.12...adapter-typeorm-v2.0.0-beta.13) (2026-07-28)


### ⚠ BREAKING CHANGES

* @rapiq/sql, @rapiq/typeorm, @rapiq/prisma and @rapiq/memory are now published as @rapiq/adapter-sql, @rapiq/adapter-typeorm, @rapiq/adapter-prisma and @rapiq/adapter-memory.

### Code Refactoring

* prefix backend packages with adapter- ([#858](https://github.com/tada5hi/rapiq/issues/858)) ([1f43ad4](https://github.com/tada5hi/rapiq/commit/1f43ad4b52dcea413e2004d8d17d4a09afcd2d02))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.12 to ^2.0.0-beta.13
    * @rapiq/parser-simple bumped from ^2.0.0-beta.12 to ^2.0.0-beta.13
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.12 to ^2.0.0-beta.13
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.12 to ^2.0.0-beta.13
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.12 to ^2.0.0-beta.13
    * @rapiq/adapter-sql bumped from ^2.0.0-beta.12 to ^2.0.0-beta.13

## [2.0.0-beta.12](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.11...typeorm-v2.0.0-beta.12) (2026-07-28)


### Miscellaneous Chores

* **typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12
    * @rapiq/parser-simple bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12
    * @rapiq/sql bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12
    * @rapiq/memory bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12
    * @rapiq/sql bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12

## [2.0.0-beta.11](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.10...typeorm-v2.0.0-beta.11) (2026-07-27)


### Bug Fixes

* narrow an included relation to its per-relation fieldset ([#847](https://github.com/tada5hi/rapiq/issues/847)) ([#850](https://github.com/tada5hi/rapiq/issues/850)) ([bc6acef](https://github.com/tada5hi/rapiq/commit/bc6acefdb855a24af68d142e9e14010825794ca4))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11
    * @rapiq/parser-simple bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11
    * @rapiq/sql bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11
    * @rapiq/memory bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11
    * @rapiq/sql bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11

## [2.0.0-beta.10](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.9...typeorm-v2.0.0-beta.10) (2026-07-26)


### Features

* condition-returning and batched key validation hooks ([#830](https://github.com/tada5hi/rapiq/issues/830)) ([#837](https://github.com/tada5hi/rapiq/issues/837)) ([ceda0b4](https://github.com/tada5hi/rapiq/commit/ceda0b4f6ef51f2ac1f68b17da1fa7f635d44532))
* **prisma:** add prisma adapter ([#838](https://github.com/tada5hi/rapiq/issues/838)) ([83c9c94](https://github.com/tada5hi/rapiq/commit/83c9c94db1d178b17798c9b106f99cdf027cfb65))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10
    * @rapiq/parser-simple bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10
    * @rapiq/sql bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10
    * @rapiq/memory bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10
    * @rapiq/sql bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10

## [2.0.0-beta.9](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.8...typeorm-v2.0.0-beta.9) (2026-07-24)


### Features

* **typeorm:** add id-only relation hydration for grouped pagination ([#832](https://github.com/tada5hi/rapiq/issues/832)) ([2907723](https://github.com/tada5hi/rapiq/commit/2907723a09ced7145e4b8e256b4bb407ad754297)), closes [#828](https://github.com/tada5hi/rapiq/issues/828)


### Bug Fixes

* **typeorm:** stop double-projecting included relations ([#831](https://github.com/tada5hi/rapiq/issues/831)) ([#834](https://github.com/tada5hi/rapiq/issues/834)) ([842b96c](https://github.com/tada5hi/rapiq/commit/842b96c956c485ba945bd4a030f7206e57b8957e))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.8 to ^2.0.0-beta.9
    * @rapiq/parser-simple bumped from ^2.0.0-beta.8 to ^2.0.0-beta.9
    * @rapiq/sql bumped from ^2.0.0-beta.8 to ^2.0.0-beta.9
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.8 to ^2.0.0-beta.9
    * @rapiq/sql bumped from ^2.0.0-beta.8 to ^2.0.0-beta.9

## [2.0.0-beta.8](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.7...typeorm-v2.0.0-beta.8) (2026-07-24)


### Bug Fixes

* **typeorm:** hydrate included relations & allow json columns in fields ([#824](https://github.com/tada5hi/rapiq/issues/824)) ([#825](https://github.com/tada5hi/rapiq/issues/825)) ([6552d51](https://github.com/tada5hi/rapiq/commit/6552d518a755f27c0a3508e237a161050be67074))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.7 to ^2.0.0-beta.8
    * @rapiq/parser-simple bumped from ^2.0.0-beta.7 to ^2.0.0-beta.8
    * @rapiq/sql bumped from ^2.0.0-beta.7 to ^2.0.0-beta.8
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.7 to ^2.0.0-beta.8
    * @rapiq/sql bumped from ^2.0.0-beta.7 to ^2.0.0-beta.8

## [2.0.0-beta.7](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.6...typeorm-v2.0.0-beta.7) (2026-07-22)


### Miscellaneous Chores

* **typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.6 to ^2.0.0-beta.7
    * @rapiq/parser-simple bumped from ^2.0.0-beta.6 to ^2.0.0-beta.7
    * @rapiq/sql bumped from ^2.0.0-beta.6 to ^2.0.0-beta.7
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.6 to ^2.0.0-beta.7
    * @rapiq/sql bumped from ^2.0.0-beta.6 to ^2.0.0-beta.7

## [2.0.0-beta.6](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.5...typeorm-v2.0.0-beta.6) (2026-07-21)


### Features

* first-class not() negation in the public condition IR ([#812](https://github.com/tada5hi/rapiq/issues/812)) ([d63e0a3](https://github.com/tada5hi/rapiq/commit/d63e0a33776e6d9ad8a8a16fde9423a6ad0ff3b5)), closes [#811](https://github.com/tada5hi/rapiq/issues/811)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.5 to ^2.0.0-beta.6
    * @rapiq/parser-simple bumped from ^2.0.0-beta.5 to ^2.0.0-beta.6
    * @rapiq/sql bumped from ^2.0.0-beta.5 to ^2.0.0-beta.6
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.5 to ^2.0.0-beta.6
    * @rapiq/sql bumped from ^2.0.0-beta.5 to ^2.0.0-beta.6

## [2.0.0-beta.5](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.4...typeorm-v2.0.0-beta.5) (2026-07-21)


### Miscellaneous Chores

* **typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.4 to ^2.0.0-beta.5
    * @rapiq/parser-simple bumped from ^2.0.0-beta.4 to ^2.0.0-beta.5
    * @rapiq/sql bumped from ^2.0.0-beta.4 to ^2.0.0-beta.5
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.4 to ^2.0.0-beta.5
    * @rapiq/sql bumped from ^2.0.0-beta.4 to ^2.0.0-beta.5

## [2.0.0-beta.4](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.3...typeorm-v2.0.0-beta.4) (2026-07-20)


### Features

* **typeorm:** add assertSchemaMatchesEntity validation helper ([#805](https://github.com/tada5hi/rapiq/issues/805)) ([7600255](https://github.com/tada5hi/rapiq/commit/7600255849e822de10e72b431912b69938c22774)), closes [#800](https://github.com/tada5hi/rapiq/issues/800)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.3 to ^2.0.0-beta.4
    * @rapiq/parser-simple bumped from ^2.0.0-beta.3 to ^2.0.0-beta.4
    * @rapiq/sql bumped from ^2.0.0-beta.3 to ^2.0.0-beta.4
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.3 to ^2.0.0-beta.4
    * @rapiq/sql bumped from ^2.0.0-beta.3 to ^2.0.0-beta.4

## [2.0.0-beta.3](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.2...typeorm-v2.0.0-beta.3) (2026-07-20)


### Miscellaneous Chores

* **typeorm:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.2 to ^2.0.0-beta.3
    * @rapiq/parser-simple bumped from ^2.0.0-beta.2 to ^2.0.0-beta.3
    * @rapiq/sql bumped from ^2.0.0-beta.2 to ^2.0.0-beta.3
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.2 to ^2.0.0-beta.3
    * @rapiq/sql bumped from ^2.0.0-beta.2 to ^2.0.0-beta.3

## [2.0.0-beta.2](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.1...typeorm-v2.0.0-beta.2) (2026-07-20)


### Features

* **typeorm:** derive schemas from entity metadata ([#780](https://github.com/tada5hi/rapiq/issues/780)) ([bbce8e1](https://github.com/tada5hi/rapiq/commit/bbce8e1ed27722b535c54cc83a72ab1afa8f1c55))


### Bug Fixes

* **sql:** let the backend decide whether a dotted prefix is a relation ([#787](https://github.com/tada5hi/rapiq/issues/787)) ([340f6e6](https://github.com/tada5hi/rapiq/commit/340f6e633eb0ced3e36e0850a29644e929a8ddfe)), closes [#779](https://github.com/tada5hi/rapiq/issues/779)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.1 to ^2.0.0-beta.2
    * @rapiq/parser-simple bumped from ^2.0.0-beta.1 to ^2.0.0-beta.2
    * @rapiq/sql bumped from ^2.0.0-beta.1 to ^2.0.0-beta.2
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.1 to ^2.0.0-beta.2
    * @rapiq/sql bumped from ^2.0.0-beta.1 to ^2.0.0-beta.2

## [2.0.0-beta.1](https://github.com/tada5hi/rapiq/compare/typeorm-v2.0.0-beta.0...typeorm-v2.0.0-beta.1) (2026-07-19)


### Bug Fixes

* **typeorm:** resolve filter property paths to database column names ([eecb486](https://github.com/tada5hi/rapiq/commit/eecb4869a475571fab4c684f68359a78c3d474e3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.0 to ^2.0.0-beta.1
    * @rapiq/parser-simple bumped from ^2.0.0-beta.0 to ^2.0.0-beta.1
    * @rapiq/sql bumped from ^2.0.0-beta.0 to ^2.0.0-beta.1
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.0 to ^2.0.0-beta.1
    * @rapiq/sql bumped from ^2.0.0-beta.0 to ^2.0.0-beta.1

## [2.0.0-beta.0](https://github.com/tada5hi/rapiq/compare/typeorm-v1.0.0...typeorm-v2.0.0-beta.0) (2026-07-17)


### ⚠ BREAKING CHANGES

* **typeorm:** @rapiq/typeorm now requires typeorm ^1.1.0; consumers on typeorm 0.3.x are no longer supported.
* every elemMatch node now opens its own quantifier scope in @rapiq/memory - two elemMatches on one field (or an elemMatch beside a dotted sibling) bind independent elements (mongo semantics) instead of sharing one binding. $-prefixed keys are no longer accepted as field names in the build-layer filters object grammar. In the expression filter dialect, elemMatch is now a reserved keyword and $-prefixed words are reserved markers, so fields with these names no longer tokenize.
* the filters Validator type returns MaybeAsync<IFilter | undefined> (no void); relation aliases longer than 63 characters gain a hash suffix; TypeORM filter parameters are named rapiq_<n>_<i> instead of positional 0, 1, ...
* **codec-url:** remove @rapiq/codec-url-simple and @rapiq/codec-url-expression as standalone packages.
* relation aliases now use length-prefixed path segments to avoid collisions.
* eq/ne/in/nin match strings case-insensitively on every adapter; previously case behavior followed the database collation (case-sensitive on postgres/sqlite/oracle and in @rapiq/memory).
* generated SQL aliases for nested relation paths are now path-qualified (role.realm joins as role_realm, not realm); pre-existing consumer joins for nested paths are only recognized under the path-qualified alias.
* **core:** the parameter node interfaces (IFields, IFilters, IPagination, IRelations, ISorts) gained merge (and, or on IFilters) methods; custom implementations must provide them. QueryBuilder is deprecated in favor of defineQuery.
* **typeorm:** relations now join with LEFT JOIN by default instead of INNER JOIN; records with absent relations are kept. Pass relations.joinType: 'inner' to restore the previous behavior.
* **sql:** null filter values now emit IS NULL predicates instead of bound parameters; the mssql preset no longer throws for anchored string operators and throws AdapterError (not Error) for regex.
* package rapiq renamed

### Features

* add ITSELF self-reference marker for element-level $elemMatch and $all ([#770](https://github.com/tada5hi/rapiq/issues/770)) ([e1d5c4c](https://github.com/tada5hi/rapiq/commit/e1d5c4c0f4c94bcde359aa92cc118cd773641c03))
* add size array-length filter operator ([#771](https://github.com/tada5hi/rapiq/issues/771)) ([013bf06](https://github.com/tada5hi/rapiq/commit/013bf06be06d1aef808f50e9a5dc922ab36f75ab))
* case-insensitive string equality with per-field opt-out ([#762](https://github.com/tada5hi/rapiq/issues/762)) ([5821c59](https://github.com/tada5hi/rapiq/commit/5821c593497a5c779d72dd0b4494cc36991284b1))
* codec package & intermediate representations (IR) ([#659](https://github.com/tada5hi/rapiq/issues/659)) ([b384624](https://github.com/tada5hi/rapiq/commit/b384624957f9861fa0959ef44b3522d06c4f8c20))
* **codec-url:** consolidate URL codecs ([#765](https://github.com/tada5hi/rapiq/issues/765)) ([b7a7f41](https://github.com/tada5hi/rapiq/commit/b7a7f41be791324e8069ab4d800b41f329efd729))
* **core:** typed build layer, condition helpers & query merge ([#747](https://github.com/tada5hi/rapiq/issues/747)) ([fd2fae7](https://github.com/tada5hi/rapiq/commit/fd2fae7d5b9611b0ff4633fa179dc527d98312aa))
* replace interpreter with visitor pattern ([#668](https://github.com/tada5hi/rapiq/issues/668)) ([a9c4ae5](https://github.com/tada5hi/rapiq/commit/a9c4ae5f56de8e87da22176711bbc45ef8addb24))
* sql & typeorm package ([#638](https://github.com/tada5hi/rapiq/issues/638)) ([e461073](https://github.com/tada5hi/rapiq/commit/e4610737c03ff59807ad588aecf618b7af390dfc))
* **sql:** fragment assembly, null semantics, MSSQL LIKE fallback, typed adapter errors ([#741](https://github.com/tada5hi/rapiq/issues/741)) ([7a5e439](https://github.com/tada5hi/rapiq/commit/7a5e4391b6de2eace89d0103f48c4fd128f2a1d4))
* **typeorm:** dialect detection, left-join default, onJoin hook, idempotent joins, pagination echo ([#743](https://github.com/tada5hi/rapiq/issues/743)) ([f7c33c0](https://github.com/tada5hi/rapiq/commit/f7c33c0f061da651e9fc1a7aab0807f9101940db))


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 7 updates ([#740](https://github.com/tada5hi/rapiq/issues/740)) ([098a911](https://github.com/tada5hi/rapiq/commit/098a911e43a2913bb2cbb251137ab95bc1a56fe0))
* **deps:** bump the minorandpatch group across 1 directory with 9 updates ([#689](https://github.com/tada5hi/rapiq/issues/689)) ([bcd7721](https://github.com/tada5hi/rapiq/commit/bcd7721ab8ab8afa3b319d8e6dfaa963194412d9))
* harden filter validation and adapter state preservation ([#766](https://github.com/tada5hi/rapiq/issues/766)) ([97e11d4](https://github.com/tada5hi/rapiq/commit/97e11d450e8596d6a90869d30453f363add82bb9))
* harden v2 beta release ([#763](https://github.com/tada5hi/rapiq/issues/763)) ([51a906a](https://github.com/tada5hi/rapiq/commit/51a906aa1e5d9e8e4bd1e4dc0f9fce8ec4aaddeb))
* path-qualify join aliases for nested relations ([#760](https://github.com/tada5hi/rapiq/issues/760)) ([7ea88f4](https://github.com/tada5hi/rapiq/commit/7ea88f47e5778b3a9e6dda091b7b0f579b4286fb))
* respect field operator in visitor ([3d32458](https://github.com/tada5hi/rapiq/commit/3d324588d81e367a3a7e944050bb54518e8526ce))
* **sql:** render negated filter operators null-inclusively ([#758](https://github.com/tada5hi/rapiq/issues/758)) ([374a2d9](https://github.com/tada5hi/rapiq/commit/374a2d9ba6cd013225b773f1fe583bb33a1af58b))
* typing & test suite ([5f7b2e7](https://github.com/tada5hi/rapiq/commit/5f7b2e78cf9825cbffb0a548b54e519f67a623be))


### Code Refactoring

* rename rapiq package to @rapiq/core ([#694](https://github.com/tada5hi/rapiq/issues/694)) ([89ffc31](https://github.com/tada5hi/rapiq/commit/89ffc31b8a31286213de5a890199d88fbe160313))


### Build System

* **typeorm:** require typeorm ^1.1.0 ([1ee6ab2](https://github.com/tada5hi/rapiq/commit/1ee6ab2cc9cc9fb04150ae6e6f246ee2f85d8ee2))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^1.0.0 to ^2.0.0-beta.0
    * @rapiq/parser-simple bumped from ^1.0.0 to ^2.0.0-beta.0
    * @rapiq/sql bumped from ^1.0.0 to ^2.0.0-beta.0
  * peerDependencies
    * @rapiq/core bumped from ^1.0.0 to ^2.0.0-beta.0
    * @rapiq/sql bumped from ^1.0.0 to ^2.0.0-beta.0
