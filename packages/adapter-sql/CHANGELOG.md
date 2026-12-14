# Changelog

## [2.12.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.11.0...adapter-sql-v2.12.0) (2026-12-14)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
  * peerDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
    * @rapiq/adapter-kit bumped from ^0.1.5 to ^0.1.6
    * @rapiq/adapter-memory bumped from ^2.11.0 to ^2.12.0

## [2.11.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.10.0...adapter-sql-v2.11.0) (2026-12-11)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
  * peerDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
    * @rapiq/adapter-kit bumped from ^0.1.4 to ^0.1.5
    * @rapiq/adapter-memory bumped from ^2.10.0 to ^2.11.0

## [2.10.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.9.0...adapter-sql-v2.10.0) (2026-12-11)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.9.0 to ^2.10.0
  * peerDependencies
    * @rapiq/core bumped from ^2.9.0 to ^2.10.0
    * @rapiq/adapter-kit bumped from ^0.1.3 to ^0.1.4
    * @rapiq/adapter-memory bumped from ^2.9.0 to ^2.10.0

## [2.9.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.8.1...adapter-sql-v2.9.0) (2026-12-08)


### Features

* **adapter-kit:** let a key-value encode return several operands ([#1104](https://github.com/tada5hi/rapiq/issues/1104)) ([fcbd35d](https://github.com/tada5hi/rapiq/commit/fcbd35dae2ea013ba994c44e5af068cfdde1c3b2))
* **adapter-kit:** let a key-value source filter on a separate column, without case folding ([#1103](https://github.com/tada5hi/rapiq/issues/1103)) ([dbe5cf4](https://github.com/tada5hi/rapiq/commit/dbe5cf4d04d3c9e5b75a4ad4cb8e8f5c5aff8bea))
* **adapter-sql:** let a fields adapter resolve column names like filters and sorts ([#1096](https://github.com/tada5hi/rapiq/issues/1096)) ([158f665](https://github.com/tada5hi/rapiq/commit/158f6650a1174b941373667880e3cd94d44db2b3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0
  * peerDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0
    * @rapiq/adapter-kit bumped from ^0.1.2 to ^0.1.3
    * @rapiq/adapter-memory bumped from ^2.8.1 to ^2.9.0

## [2.8.1](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.8.0...adapter-sql-v2.8.1) (2026-12-07)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
  * peerDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
    * @rapiq/adapter-kit bumped from ^0.1.1 to ^0.1.2
    * @rapiq/adapter-memory bumped from ^2.8.0 to ^2.8.1

## [2.8.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.7.0...adapter-sql-v2.8.0) (2026-12-07)


### Bug Fixes

* read a relation a field names whole alike in every adapter ([#1084](https://github.com/tada5hi/rapiq/issues/1084)) ([16b312a](https://github.com/tada5hi/rapiq/commit/16b312a0e96efaaed53f6e198fd7494faa076e03))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
  * peerDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
    * @rapiq/adapter-kit bumped from ^0.1.0 to ^0.1.1
    * @rapiq/adapter-memory bumped from ^2.7.0 to ^2.8.0

## [2.7.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.6.0...adapter-sql-v2.7.0) (2026-12-06)


### Features

* **adapter-sql:** resolve keys through key resolvers in adapter-sql and adapter-typeorm ([#1056](https://github.com/tada5hi/rapiq/issues/1056)) ([a81f643](https://github.com/tada5hi/rapiq/commit/a81f6436081072b43b88308ccefb32fbc1b5a30c))
* add findMany and findManyAndCount runners to the typeorm, prisma and drizzle adapters ([#1070](https://github.com/tada5hi/rapiq/issues/1070)) ([7e5aff9](https://github.com/tada5hi/rapiq/commit/7e5aff9490e28ed6f3e01c89720d2f5843b56e9e))
* **core:** admit wildcard keys in allow-lists ([#1051](https://github.com/tada5hi/rapiq/issues/1051)) ([e53ddf3](https://github.com/tada5hi/rapiq/commit/e53ddf3905e297185339e3a866c9a5abb2c5c1c4))
* declare portable key resolvers on the schema and filter them through conditions ([#1078](https://github.com/tada5hi/rapiq/issues/1078)) ([625ae77](https://github.com/tada5hi/rapiq/commit/625ae7791b26856cb6d34d9700a2aee11638c0b6))
* let a key load reference several columns and fetch on every adapter ([#1076](https://github.com/tada5hi/rapiq/issues/1076)) ([dddb246](https://github.com/tada5hi/rapiq/commit/dddb246a31a946a4bba29024fc094d9a8f5f6efd))
* let key resolvers serve any source ([#1073](https://github.com/tada5hi/rapiq/issues/1073)) ([a682353](https://github.com/tada5hi/rapiq/commit/a68235322b5ff5a728e5096c24ed3084430fad33))
* register key resolvers by schema and read keys relative to it ([#1077](https://github.com/tada5hi/rapiq/issues/1077)) ([6829a51](https://github.com/tada5hi/rapiq/commit/6829a510a9f472bfd590458c265396a6750de52e))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0
  * peerDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0
    * @rapiq/adapter-kit bumped from ^2.6.0 to ^0.1.0
    * @rapiq/adapter-memory bumped from ^2.6.0 to ^2.7.0

## [2.6.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.5.1...adapter-sql-v2.6.0) (2026-12-04)


### Features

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
  * peerDependencies
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0
    * @rapiq/adapter-memory bumped from ^2.5.1 to ^2.6.0

## [2.5.1](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.5.0...adapter-sql-v2.5.1) (2026-11-23)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1
  * peerDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1
    * @rapiq/adapter-memory bumped from ^2.5.0 to ^2.5.1

## [2.5.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.4.1...adapter-sql-v2.5.0) (2026-11-21)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0
  * peerDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0
    * @rapiq/adapter-memory bumped from ^2.4.1 to ^2.5.0

## [2.4.1](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.4.0...adapter-sql-v2.4.1) (2026-11-11)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1
  * peerDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1
    * @rapiq/adapter-memory bumped from ^2.4.0 to ^2.4.1

## [2.4.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.3.0...adapter-sql-v2.4.0) (2026-09-23)


### Features

* lower groups and aggregates in the memory, sql and typeorm adapters ([#947](https://github.com/tada5hi/rapiq/issues/947)) ([eebb88c](https://github.com/tada5hi/rapiq/commit/eebb88ce9aec2b4110f18f59335c9dce654d15de))
* parse and transport groups and aggregates ([#946](https://github.com/tada5hi/rapiq/issues/946)) ([f5f2b8f](https://github.com/tada5hi/rapiq/commit/f5f2b8f20a19d93a2eb38faf3a3ca735c180d32e))


### Bug Fixes

* harden grouped queries (group keys, paging order, validate hooks, typeorm EXISTS) ([#952](https://github.com/tada5hi/rapiq/issues/952)) ([ab806b3](https://github.com/tada5hi/rapiq/commit/ab806b3aa3c74b56d7b5ce6ea63a7fdb82f82e25))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.3.0 to ^2.4.0
  * peerDependencies
    * @rapiq/core bumped from ^2.3.0 to ^2.4.0
    * @rapiq/adapter-memory bumped from ^2.3.0 to ^2.4.0

## [2.3.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.2.0...adapter-sql-v2.3.0) (2026-09-22)


### Features

* **adapter-sql:** render anchored operators as LIKE on every dialect ([#937](https://github.com/tada5hi/rapiq/issues/937)) ([082e914](https://github.com/tada5hi/rapiq/commit/082e914081c05ea0aaf401eff8ea11fe64b58b00)), closes [#934](https://github.com/tada5hi/rapiq/issues/934)


### Bug Fixes

* preserve literal filter matching across adapters ([#944](https://github.com/tada5hi/rapiq/issues/944)) ([dd09a6e](https://github.com/tada5hi/rapiq/commit/dd09a6efd90c8a74bd4c24e8abc28e43efead406)), closes [#940](https://github.com/tada5hi/rapiq/issues/940) [#941](https://github.com/tada5hi/rapiq/issues/941) [#942](https://github.com/tada5hi/rapiq/issues/942)
* read date filter operands as instants in every adapter ([#943](https://github.com/tada5hi/rapiq/issues/943)) ([f38cb26](https://github.com/tada5hi/rapiq/commit/f38cb26696ffa9de1ee1344b06898bb1a11ff5d5))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.2.0 to ^2.3.0
  * peerDependencies
    * @rapiq/core bumped from ^2.2.0 to ^2.3.0
    * @rapiq/adapter-memory bumped from ^2.2.0 to ^2.3.0

## [2.2.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.1.0...adapter-sql-v2.2.0) (2026-08-16)


### Features

* call-time throwOnFailure override, mod as a dialect capability, structured feature tag ([#912](https://github.com/tada5hi/rapiq/issues/912)) ([cac568a](https://github.com/tada5hi/rapiq/commit/cac568ab04c25ad4ccce3e509c462e8319f4047a))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.1.0 to ^2.2.0
  * peerDependencies
    * @rapiq/core bumped from ^2.1.0 to ^2.2.0
    * @rapiq/adapter-memory bumped from ^2.1.0 to ^2.2.0

## [2.1.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0...adapter-sql-v2.1.0) (2026-08-12)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0 to ^2.1.0
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0 to ^2.1.0
    * @rapiq/adapter-memory bumped from ^2.0.0 to ^2.1.0

## [2.0.0](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0-beta.20...adapter-sql-v2.0.0) (2026-08-11)


### Miscellaneous Chores

* release 2.0.0 ([f71d633](https://github.com/tada5hi/rapiq/commit/f71d633c43031d9f1b6134ebe5775c74ad8b59f3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.20 to ^2.0.0
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.20 to ^2.0.0
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.20 to ^2.0.0

## [2.0.0-beta.20](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0-beta.19...adapter-sql-v2.0.0-beta.20) (2026-08-10)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20

## [2.0.0-beta.19](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0-beta.18...adapter-sql-v2.0.0-beta.19) (2026-08-07)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19

## [2.0.0-beta.18](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0-beta.17...adapter-sql-v2.0.0-beta.18) (2026-08-06)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18

## [2.0.0-beta.17](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0-beta.16...adapter-sql-v2.0.0-beta.17) (2026-08-05)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17

## [2.0.0-beta.16](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0-beta.15...adapter-sql-v2.0.0-beta.16) (2026-08-04)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16

## [2.0.0-beta.15](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0-beta.14...adapter-sql-v2.0.0-beta.15) (2026-08-03)


### Miscellaneous Chores

* **adapter-sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15

## [2.0.0-beta.14](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0-beta.13...adapter-sql-v2.0.0-beta.14) (2026-08-02)


### ⚠ BREAKING CHANGES

* pass caseSensitive directly in the execute options (sql/typeorm) and compileQuery/applyQuery options (memory); the visitor and filters wrappers are gone from those surfaces.

### Bug Fixes

* **adapters:** cross-backend drift fixes from the architecture audit ([#865](https://github.com/tada5hi/rapiq/issues/865)) ([d54c80f](https://github.com/tada5hi/rapiq/commit/d54c80f52e6f7996e18e9666c85f67cb50986792))


### Code Refactoring

* move the caseSensitive option to the top level everywhere ([#868](https://github.com/tada5hi/rapiq/issues/868)) ([d72f517](https://github.com/tada5hi/rapiq/commit/d72f51725dc80f800016938f894247cf301c5a42))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14

## [2.0.0-beta.13](https://github.com/tada5hi/rapiq/compare/adapter-sql-v2.0.0-beta.12...adapter-sql-v2.0.0-beta.13) (2026-07-28)


### ⚠ BREAKING CHANGES

* @rapiq/sql, @rapiq/typeorm, @rapiq/prisma and @rapiq/memory are now published as @rapiq/adapter-sql, @rapiq/adapter-typeorm, @rapiq/adapter-prisma and @rapiq/adapter-memory.

### Code Refactoring

* prefix backend packages with adapter- ([#858](https://github.com/tada5hi/rapiq/issues/858)) ([1f43ad4](https://github.com/tada5hi/rapiq/commit/1f43ad4b52dcea413e2004d8d17d4a09afcd2d02))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.12 to ^2.0.0-beta.13
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.12 to ^2.0.0-beta.13
    * @rapiq/adapter-memory bumped from ^2.0.0-beta.12 to ^2.0.0-beta.13

## [2.0.0-beta.12](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.11...sql-v2.0.0-beta.12) (2026-07-28)


### Miscellaneous Chores

* **sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12
    * @rapiq/memory bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12

## [2.0.0-beta.11](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.10...sql-v2.0.0-beta.11) (2026-07-27)


### Bug Fixes

* narrow an included relation to its per-relation fieldset ([#847](https://github.com/tada5hi/rapiq/issues/847)) ([#850](https://github.com/tada5hi/rapiq/issues/850)) ([bc6acef](https://github.com/tada5hi/rapiq/commit/bc6acefdb855a24af68d142e9e14010825794ca4))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11
    * @rapiq/memory bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11

## [2.0.0-beta.10](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.9...sql-v2.0.0-beta.10) (2026-07-26)


### Features

* condition-returning and batched key validation hooks ([#830](https://github.com/tada5hi/rapiq/issues/830)) ([#837](https://github.com/tada5hi/rapiq/issues/837)) ([ceda0b4](https://github.com/tada5hi/rapiq/commit/ceda0b4f6ef51f2ac1f68b17da1fa7f635d44532))
* **prisma:** add prisma adapter ([#838](https://github.com/tada5hi/rapiq/issues/838)) ([83c9c94](https://github.com/tada5hi/rapiq/commit/83c9c94db1d178b17798c9b106f99cdf027cfb65))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10
    * @rapiq/memory bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10

## [2.0.0-beta.9](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.8...sql-v2.0.0-beta.9) (2026-07-24)


### Miscellaneous Chores

* **sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.8 to ^2.0.0-beta.9
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.8 to ^2.0.0-beta.9

## [2.0.0-beta.8](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.7...sql-v2.0.0-beta.8) (2026-07-24)


### Bug Fixes

* **typeorm:** hydrate included relations & allow json columns in fields ([#824](https://github.com/tada5hi/rapiq/issues/824)) ([#825](https://github.com/tada5hi/rapiq/issues/825)) ([6552d51](https://github.com/tada5hi/rapiq/commit/6552d518a755f27c0a3508e237a161050be67074))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.7 to ^2.0.0-beta.8
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.7 to ^2.0.0-beta.8

## [2.0.0-beta.7](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.6...sql-v2.0.0-beta.7) (2026-07-22)


### Miscellaneous Chores

* **sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.6 to ^2.0.0-beta.7
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.6 to ^2.0.0-beta.7

## [2.0.0-beta.6](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.5...sql-v2.0.0-beta.6) (2026-07-21)


### Features

* first-class not() negation in the public condition IR ([#812](https://github.com/tada5hi/rapiq/issues/812)) ([d63e0a3](https://github.com/tada5hi/rapiq/commit/d63e0a33776e6d9ad8a8a16fde9423a6ad0ff3b5)), closes [#811](https://github.com/tada5hi/rapiq/issues/811)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.5 to ^2.0.0-beta.6
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.5 to ^2.0.0-beta.6

## [2.0.0-beta.5](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.4...sql-v2.0.0-beta.5) (2026-07-21)


### Miscellaneous Chores

* **sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.4 to ^2.0.0-beta.5
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.4 to ^2.0.0-beta.5

## [2.0.0-beta.4](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.3...sql-v2.0.0-beta.4) (2026-07-20)


### Miscellaneous Chores

* **sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.3 to ^2.0.0-beta.4
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.3 to ^2.0.0-beta.4

## [2.0.0-beta.3](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.2...sql-v2.0.0-beta.3) (2026-07-20)


### Miscellaneous Chores

* **sql:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.2 to ^2.0.0-beta.3
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.2 to ^2.0.0-beta.3

## [2.0.0-beta.2](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.1...sql-v2.0.0-beta.2) (2026-07-20)


### Bug Fixes

* **sql:** let the backend decide whether a dotted prefix is a relation ([#787](https://github.com/tada5hi/rapiq/issues/787)) ([340f6e6](https://github.com/tada5hi/rapiq/commit/340f6e633eb0ced3e36e0850a29644e929a8ddfe)), closes [#779](https://github.com/tada5hi/rapiq/issues/779)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.1 to ^2.0.0-beta.2
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.1 to ^2.0.0-beta.2

## [2.0.0-beta.1](https://github.com/tada5hi/rapiq/compare/sql-v2.0.0-beta.0...sql-v2.0.0-beta.1) (2026-07-19)


### Bug Fixes

* **typeorm:** resolve filter property paths to database column names ([eecb486](https://github.com/tada5hi/rapiq/commit/eecb4869a475571fab4c684f68359a78c3d474e3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.0 to ^2.0.0-beta.1
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.0 to ^2.0.0-beta.1

## [2.0.0-beta.0](https://github.com/tada5hi/rapiq/compare/sql-v1.0.0...sql-v2.0.0-beta.0) (2026-07-17)


### ⚠ BREAKING CHANGES

* every elemMatch node now opens its own quantifier scope in @rapiq/memory - two elemMatches on one field (or an elemMatch beside a dotted sibling) bind independent elements (mongo semantics) instead of sharing one binding. $-prefixed keys are no longer accepted as field names in the build-layer filters object grammar. In the expression filter dialect, elemMatch is now a reserved keyword and $-prefixed words are reserved markers, so fields with these names no longer tokenize.
* the filters Validator type returns MaybeAsync<IFilter | undefined> (no void); relation aliases longer than 63 characters gain a hash suffix; TypeORM filter parameters are named rapiq_<n>_<i> instead of positional 0, 1, ...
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
* **core:** typed build layer, condition helpers & query merge ([#747](https://github.com/tada5hi/rapiq/issues/747)) ([fd2fae7](https://github.com/tada5hi/rapiq/commit/fd2fae7d5b9611b0ff4633fa179dc527d98312aa))
* enhance typing with interfaces and lesser coupling ([#700](https://github.com/tada5hi/rapiq/issues/700)) ([60f00b5](https://github.com/tada5hi/rapiq/commit/60f00b5b229ec129b788458ea04f7b9b4896e0bc))
* **parser-mongo:** mongodb query parser dialect ([#751](https://github.com/tada5hi/rapiq/issues/751)) ([d96711b](https://github.com/tada5hi/rapiq/commit/d96711b4d1d482761433cc879220c3a51ce88474))
* replace interpreter with visitor pattern ([#668](https://github.com/tada5hi/rapiq/issues/668)) ([a9c4ae5](https://github.com/tada5hi/rapiq/commit/a9c4ae5f56de8e87da22176711bbc45ef8addb24))
* sql & typeorm package ([#638](https://github.com/tada5hi/rapiq/issues/638)) ([e461073](https://github.com/tada5hi/rapiq/commit/e4610737c03ff59807ad588aecf618b7af390dfc))
* **sql:** fragment assembly, null semantics, MSSQL LIKE fallback, typed adapter errors ([#741](https://github.com/tada5hi/rapiq/issues/741)) ([7a5e439](https://github.com/tada5hi/rapiq/commit/7a5e4391b6de2eace89d0103f48c4fd128f2a1d4))
* startsWith, endsWith & contains operator ([#675](https://github.com/tada5hi/rapiq/issues/675)) ([40bf127](https://github.com/tada5hi/rapiq/commit/40bf1278b7901f5a82f0516900bcca2eccc405dc))
* **typeorm:** dialect detection, left-join default, onJoin hook, idempotent joins, pagination echo ([#743](https://github.com/tada5hi/rapiq/issues/743)) ([f7c33c0](https://github.com/tada5hi/rapiq/commit/f7c33c0f061da651e9fc1a7aab0807f9101940db))


### Bug Fixes

* compound wrapping, anchored regex patterns, empty IN lists, sqlite preset ([#742](https://github.com/tada5hi/rapiq/issues/742)) ([6be65b4](https://github.com/tada5hi/rapiq/commit/6be65b4295d977a67047ee9203b6087a1ab2e9e7))
* harden filter validation and adapter state preservation ([#766](https://github.com/tada5hi/rapiq/issues/766)) ([97e11d4](https://github.com/tada5hi/rapiq/commit/97e11d450e8596d6a90869d30453f363add82bb9))
* harden v2 beta release ([#763](https://github.com/tada5hi/rapiq/issues/763)) ([51a906a](https://github.com/tada5hi/rapiq/commit/51a906aa1e5d9e8e4bd1e4dc0f9fce8ec4aaddeb))
* make query properties non optional ([8115b8f](https://github.com/tada5hi/rapiq/commit/8115b8f2fe4db46ed5c380f2b0179a624fe7fafb))
* path-qualify join aliases for nested relations ([#760](https://github.com/tada5hi/rapiq/issues/760)) ([7ea88f4](https://github.com/tada5hi/rapiq/commit/7ea88f47e5778b3a9e6dda091b7b0f579b4286fb))
* remove rootAlia param in buildField fn ([85e6fff](https://github.com/tada5hi/rapiq/commit/85e6fffd7283a7dcf83d65a655d287f20af78437))
* respect field operator in visitor ([3d32458](https://github.com/tada5hi/rapiq/commit/3d324588d81e367a3a7e944050bb54518e8526ce))
* **sql:** render negated filter operators null-inclusively ([#758](https://github.com/tada5hi/rapiq/issues/758)) ([374a2d9](https://github.com/tada5hi/rapiq/commit/374a2d9ba6cd013225b773f1fe583bb33a1af58b))
* typing & test suite ([5f7b2e7](https://github.com/tada5hi/rapiq/commit/5f7b2e78cf9825cbffb0a548b54e519f67a623be))


### Code Refactoring

* rename rapiq package to @rapiq/core ([#694](https://github.com/tada5hi/rapiq/issues/694)) ([89ffc31](https://github.com/tada5hi/rapiq/commit/89ffc31b8a31286213de5a890199d88fbe160313))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^1.0.0 to ^2.0.0-beta.0
  * peerDependencies
    * @rapiq/core bumped from ^1.0.0 to ^2.0.0-beta.0
