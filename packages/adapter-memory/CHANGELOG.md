# Changelog

## [2.12.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.11.0...adapter-memory-v2.12.0) (2026-12-14)


### Features

* strict pagination numbers, toSafeInteger and a generic Result type ([#1129](https://github.com/tada5hi/rapiq/issues/1129)) ([6a979dd](https://github.com/tada5hi/rapiq/commit/6a979dde4e1ff5325da3d050bd8beef508914ddc))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
  * peerDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
    * @rapiq/adapter-kit bumped from ^0.1.5 to ^0.1.6

## [2.11.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.10.0...adapter-memory-v2.11.0) (2026-12-11)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
  * peerDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
    * @rapiq/adapter-kit bumped from ^0.1.4 to ^0.1.5

## [2.10.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.9.0...adapter-memory-v2.10.0) (2026-12-11)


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
  * peerDependencies
    * @rapiq/core bumped from ^2.9.0 to ^2.10.0
    * @rapiq/adapter-kit bumped from ^0.1.3 to ^0.1.4

## [2.9.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.8.1...adapter-memory-v2.9.0) (2026-12-08)


### Features

* **adapter-kit:** let a key-value encode return several operands ([#1104](https://github.com/tada5hi/rapiq/issues/1104)) ([fcbd35d](https://github.com/tada5hi/rapiq/commit/fcbd35dae2ea013ba994c44e5af068cfdde1c3b2))
* **adapter-kit:** let a key-value source filter on a separate column, without case folding ([#1103](https://github.com/tada5hi/rapiq/issues/1103)) ([dbe5cf4](https://github.com/tada5hi/rapiq/commit/dbe5cf4d04d3c9e5b75a4ad4cb8e8f5c5aff8bea))
* **core:** let a schema name the columns every read fetches ([#1108](https://github.com/tada5hi/rapiq/issues/1108)) ([3d012c8](https://github.com/tada5hi/rapiq/commit/3d012c836f0d946888ebf87f3cf5b1917c61d54c))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0
  * peerDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0
    * @rapiq/adapter-kit bumped from ^0.1.2 to ^0.1.3

## [2.8.1](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.8.0...adapter-memory-v2.8.1) (2026-12-07)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
  * peerDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
    * @rapiq/adapter-kit bumped from ^0.1.1 to ^0.1.2

## [2.8.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.7.0...adapter-memory-v2.8.0) (2026-12-07)


### Bug Fixes

* read a relation a field names whole alike in every adapter ([#1084](https://github.com/tada5hi/rapiq/issues/1084)) ([16b312a](https://github.com/tada5hi/rapiq/commit/16b312a0e96efaaed53f6e198fd7494faa076e03))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
  * peerDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
    * @rapiq/adapter-kit bumped from ^0.1.0 to ^0.1.1

## [2.7.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.6.0...adapter-memory-v2.7.0) (2026-12-06)


### Features

* **adapter-memory:** resolve keys through key resolvers in adapter-memory, adapter-prisma and adapter-drizzle ([#1058](https://github.com/tada5hi/rapiq/issues/1058)) ([34ef5ec](https://github.com/tada5hi/rapiq/commit/34ef5eca4980becbc3974213d3a90f5b507bd911))
* **core:** add the key resolver seam and @rapiq/adapter-kit ([#1055](https://github.com/tada5hi/rapiq/issues/1055)) ([dbdaea6](https://github.com/tada5hi/rapiq/commit/dbdaea6969577e2d496def0674e89ebe21de1997))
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

## [2.6.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.5.1...adapter-memory-v2.6.0) (2026-12-04)


### Features

* keyed relations over key-value side tables ([#1016](https://github.com/tada5hi/rapiq/issues/1016)) ([580b469](https://github.com/tada5hi/rapiq/commit/580b469d17661a3410a18bd64f9af4c365cc0435))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0
  * peerDependencies
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0

## [2.5.1](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.5.0...adapter-memory-v2.5.1) (2026-11-23)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1
  * peerDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1

## [2.5.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.4.1...adapter-memory-v2.5.0) (2026-11-21)


### Features

* **core:** gate relation filters and sorts by the schema's allowed relations ([#1003](https://github.com/tada5hi/rapiq/issues/1003)) ([2d10824](https://github.com/tada5hi/rapiq/commit/2d108244150ee119d5bb04f33d70ccd2cf6ea653))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0
  * peerDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0

## [2.4.1](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.4.0...adapter-memory-v2.4.1) (2026-11-11)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1
  * peerDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1

## [2.4.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.3.0...adapter-memory-v2.4.0) (2026-09-23)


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

## [2.3.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.2.0...adapter-memory-v2.3.0) (2026-09-22)


### Features

* **adapter-sql:** render anchored operators as LIKE on every dialect ([#937](https://github.com/tada5hi/rapiq/issues/937)) ([082e914](https://github.com/tada5hi/rapiq/commit/082e914081c05ea0aaf401eff8ea11fe64b58b00)), closes [#934](https://github.com/tada5hi/rapiq/issues/934)


### Bug Fixes

* read date filter operands as instants in every adapter ([#943](https://github.com/tada5hi/rapiq/issues/943)) ([f38cb26](https://github.com/tada5hi/rapiq/commit/f38cb26696ffa9de1ee1344b06898bb1a11ff5d5))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.2.0 to ^2.3.0
  * peerDependencies
    * @rapiq/core bumped from ^2.2.0 to ^2.3.0

## [2.2.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.1.0...adapter-memory-v2.2.0) (2026-08-16)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.1.0 to ^2.2.0
  * peerDependencies
    * @rapiq/core bumped from ^2.1.0 to ^2.2.0

## [2.1.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0...adapter-memory-v2.1.0) (2026-08-12)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0 to ^2.1.0
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0 to ^2.1.0

## [2.0.0](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0-beta.20...adapter-memory-v2.0.0) (2026-08-11)


### Miscellaneous Chores

* release 2.0.0 ([f71d633](https://github.com/tada5hi/rapiq/commit/f71d633c43031d9f1b6134ebe5775c74ad8b59f3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.20 to ^2.0.0
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.20 to ^2.0.0

## [2.0.0-beta.20](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0-beta.19...adapter-memory-v2.0.0-beta.20) (2026-08-10)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20

## [2.0.0-beta.19](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0-beta.18...adapter-memory-v2.0.0-beta.19) (2026-08-07)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19

## [2.0.0-beta.18](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0-beta.17...adapter-memory-v2.0.0-beta.18) (2026-08-06)


### ⚠ BREAKING CHANGES

* **core:** ICondition implementations must provide immutable seal() behavior; the optional Condition base is now abstract.

### Bug Fixes

* **core:** make condition composition extensible ([#887](https://github.com/tada5hi/rapiq/issues/887)) ([f4627b8](https://github.com/tada5hi/rapiq/commit/f4627b89532c24ec65617596da6b29ab6ebe7fa3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18

## [2.0.0-beta.17](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0-beta.16...adapter-memory-v2.0.0-beta.17) (2026-08-05)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17

## [2.0.0-beta.16](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0-beta.15...adapter-memory-v2.0.0-beta.16) (2026-08-04)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16

## [2.0.0-beta.15](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0-beta.14...adapter-memory-v2.0.0-beta.15) (2026-08-03)


### Miscellaneous Chores

* **adapter-memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15

## [2.0.0-beta.14](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0-beta.13...adapter-memory-v2.0.0-beta.14) (2026-08-02)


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

## [2.0.0-beta.13](https://github.com/tada5hi/rapiq/compare/adapter-memory-v2.0.0-beta.12...adapter-memory-v2.0.0-beta.13) (2026-07-28)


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

## [2.0.0-beta.12](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.11...memory-v2.0.0-beta.12) (2026-07-28)


### Miscellaneous Chores

* **memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.11 to ^2.0.0-beta.12

## [2.0.0-beta.11](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.10...memory-v2.0.0-beta.11) (2026-07-27)


### Bug Fixes

* narrow an included relation to its per-relation fieldset ([#847](https://github.com/tada5hi/rapiq/issues/847)) ([#850](https://github.com/tada5hi/rapiq/issues/850)) ([bc6acef](https://github.com/tada5hi/rapiq/commit/bc6acefdb855a24af68d142e9e14010825794ca4))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.10 to ^2.0.0-beta.11

## [2.0.0-beta.10](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.9...memory-v2.0.0-beta.10) (2026-07-26)


### Features

* condition-returning and batched key validation hooks ([#830](https://github.com/tada5hi/rapiq/issues/830)) ([#837](https://github.com/tada5hi/rapiq/issues/837)) ([ceda0b4](https://github.com/tada5hi/rapiq/commit/ceda0b4f6ef51f2ac1f68b17da1fa7f635d44532))
* **prisma:** add prisma adapter ([#838](https://github.com/tada5hi/rapiq/issues/838)) ([83c9c94](https://github.com/tada5hi/rapiq/commit/83c9c94db1d178b17798c9b106f99cdf027cfb65))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.9 to ^2.0.0-beta.10

## [2.0.0-beta.9](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.8...memory-v2.0.0-beta.9) (2026-07-24)


### Miscellaneous Chores

* **memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.8 to ^2.0.0-beta.9
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.8 to ^2.0.0-beta.9

## [2.0.0-beta.8](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.7...memory-v2.0.0-beta.8) (2026-07-24)


### Miscellaneous Chores

* **memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.7 to ^2.0.0-beta.8
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.7 to ^2.0.0-beta.8

## [2.0.0-beta.7](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.6...memory-v2.0.0-beta.7) (2026-07-22)


### Features

* **memory:** accept ICondition in compileFilters ([#818](https://github.com/tada5hi/rapiq/issues/818)) ([65a4115](https://github.com/tada5hi/rapiq/commit/65a4115402a6eece0a7e59ef28e57b92c854122e))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.6 to ^2.0.0-beta.7
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.6 to ^2.0.0-beta.7

## [2.0.0-beta.6](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.5...memory-v2.0.0-beta.6) (2026-07-21)


### Features

* first-class not() negation in the public condition IR ([#812](https://github.com/tada5hi/rapiq/issues/812)) ([d63e0a3](https://github.com/tada5hi/rapiq/commit/d63e0a33776e6d9ad8a8a16fde9423a6ad0ff3b5)), closes [#811](https://github.com/tada5hi/rapiq/issues/811)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.5 to ^2.0.0-beta.6
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.5 to ^2.0.0-beta.6

## [2.0.0-beta.5](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.4...memory-v2.0.0-beta.5) (2026-07-21)


### Miscellaneous Chores

* **memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.4 to ^2.0.0-beta.5
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.4 to ^2.0.0-beta.5

## [2.0.0-beta.4](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.3...memory-v2.0.0-beta.4) (2026-07-20)


### Miscellaneous Chores

* **memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.3 to ^2.0.0-beta.4
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.3 to ^2.0.0-beta.4

## [2.0.0-beta.3](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.2...memory-v2.0.0-beta.3) (2026-07-20)


### Miscellaneous Chores

* **memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.2 to ^2.0.0-beta.3
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.2 to ^2.0.0-beta.3

## [2.0.0-beta.2](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.1...memory-v2.0.0-beta.2) (2026-07-20)


### Features

* **memory:** accept boolean for caseSensitive filter option ([#782](https://github.com/tada5hi/rapiq/issues/782)) ([96cbe60](https://github.com/tada5hi/rapiq/commit/96cbe60d2e8b709752c8d38dbcf03e2ff31ca31e)), closes [#775](https://github.com/tada5hi/rapiq/issues/775)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.1 to ^2.0.0-beta.2
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.1 to ^2.0.0-beta.2

## [2.0.0-beta.1](https://github.com/tada5hi/rapiq/compare/memory-v2.0.0-beta.0...memory-v2.0.0-beta.1) (2026-07-19)


### Miscellaneous Chores

* **memory:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.0 to ^2.0.0-beta.1
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.0 to ^2.0.0-beta.1

## [2.0.0-beta.0](https://github.com/tada5hi/rapiq/compare/memory-v1.0.0...memory-v2.0.0-beta.0) (2026-07-17)


### ⚠ BREAKING CHANGES

* every elemMatch node now opens its own quantifier scope in @rapiq/memory - two elemMatches on one field (or an elemMatch beside a dotted sibling) bind independent elements (mongo semantics) instead of sharing one binding. $-prefixed keys are no longer accepted as field names in the build-layer filters object grammar. In the expression filter dialect, elemMatch is now a reserved keyword and $-prefixed words are reserved markers, so fields with these names no longer tokenize.
* relation aliases now use length-prefixed path segments to avoid collisions.
* eq/ne/in/nin match strings case-insensitively on every adapter; previously case behavior followed the database collation (case-sensitive on postgres/sqlite/oracle and in @rapiq/memory).

### Features

* add ITSELF self-reference marker for element-level $elemMatch and $all ([#770](https://github.com/tada5hi/rapiq/issues/770)) ([e1d5c4c](https://github.com/tada5hi/rapiq/commit/e1d5c4c0f4c94bcde359aa92cc118cd773641c03))
* add size array-length filter operator ([#771](https://github.com/tada5hi/rapiq/issues/771)) ([013bf06](https://github.com/tada5hi/rapiq/commit/013bf06be06d1aef808f50e9a5dc922ab36f75ab))
* case-insensitive string equality with per-field opt-out ([#762](https://github.com/tada5hi/rapiq/issues/762)) ([5821c59](https://github.com/tada5hi/rapiq/commit/5821c593497a5c779d72dd0b4494cc36991284b1))
* **memory:** in-memory query evaluation adapter ([#753](https://github.com/tada5hi/rapiq/issues/753)) ([e03c251](https://github.com/tada5hi/rapiq/commit/e03c2518df9a5238ed4f41afd37b99b41b8302a1))


### Bug Fixes

* harden v2 beta release ([#763](https://github.com/tada5hi/rapiq/issues/763)) ([51a906a](https://github.com/tada5hi/rapiq/commit/51a906aa1e5d9e8e4bd1e4dc0f9fce8ec4aaddeb))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^1.0.0 to ^2.0.0-beta.0
  * peerDependencies
    * @rapiq/core bumped from ^1.0.0 to ^2.0.0-beta.0
