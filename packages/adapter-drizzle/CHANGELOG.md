# Changelog

## [2.12.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.11.0...adapter-drizzle-v2.12.0) (2026-12-14)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
  * peerDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
    * @rapiq/adapter-kit bumped from ^0.1.5 to ^0.1.6
    * @rapiq/adapter-memory bumped from ^2.11.0 to ^2.12.0

## [2.11.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.10.0...adapter-drizzle-v2.11.0) (2026-12-11)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
  * peerDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
    * @rapiq/adapter-kit bumped from ^0.1.4 to ^0.1.5
    * @rapiq/adapter-memory bumped from ^2.10.0 to ^2.11.0

## [2.10.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.9.0...adapter-drizzle-v2.10.0) (2026-12-11)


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
    * @rapiq/adapter-memory bumped from ^2.9.0 to ^2.10.0

## [2.9.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.8.1...adapter-drizzle-v2.9.0) (2026-12-08)


### Features

* **adapter-kit:** let a key-value source filter on a separate column, without case folding ([#1103](https://github.com/tada5hi/rapiq/issues/1103)) ([dbe5cf4](https://github.com/tada5hi/rapiq/commit/dbe5cf4d04d3c9e5b75a4ad4cb8e8f5c5aff8bea))
* **core:** let a schema name the columns every read fetches ([#1108](https://github.com/tada5hi/rapiq/issues/1108)) ([3d012c8](https://github.com/tada5hi/rapiq/commit/3d012c836f0d946888ebf87f3cf5b1917c61d54c))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0
  * peerDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0
    * @rapiq/adapter-kit bumped from ^0.1.2 to ^0.1.3
    * @rapiq/adapter-memory bumped from ^2.8.1 to ^2.9.0

## [2.8.1](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.8.0...adapter-drizzle-v2.8.1) (2026-12-07)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
  * peerDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
    * @rapiq/adapter-kit bumped from ^0.1.1 to ^0.1.2
    * @rapiq/adapter-memory bumped from ^2.8.0 to ^2.8.1

## [2.8.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.7.0...adapter-drizzle-v2.8.0) (2026-12-07)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
  * peerDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
    * @rapiq/adapter-kit bumped from ^0.1.0 to ^0.1.1
    * @rapiq/adapter-memory bumped from ^2.7.0 to ^2.8.0

## [2.7.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.6.0...adapter-drizzle-v2.7.0) (2026-12-06)


### Features

* **adapter-memory:** resolve keys through key resolvers in adapter-memory, adapter-prisma and adapter-drizzle ([#1058](https://github.com/tada5hi/rapiq/issues/1058)) ([34ef5ec](https://github.com/tada5hi/rapiq/commit/34ef5eca4980becbc3974213d3a90f5b507bd911))
* add findMany and findManyAndCount runners to the typeorm, prisma and drizzle adapters ([#1070](https://github.com/tada5hi/rapiq/issues/1070)) ([7e5aff9](https://github.com/tada5hi/rapiq/commit/7e5aff9490e28ed6f3e01c89720d2f5843b56e9e))
* **core:** admit wildcard keys in allow-lists ([#1051](https://github.com/tada5hi/rapiq/issues/1051)) ([e53ddf3](https://github.com/tada5hi/rapiq/commit/e53ddf3905e297185339e3a866c9a5abb2c5c1c4))
* declare portable key resolvers on the schema and filter them through conditions ([#1078](https://github.com/tada5hi/rapiq/issues/1078)) ([625ae77](https://github.com/tada5hi/rapiq/commit/625ae7791b26856cb6d34d9700a2aee11638c0b6))
* let a key load reference several columns and fetch on every adapter ([#1076](https://github.com/tada5hi/rapiq/issues/1076)) ([dddb246](https://github.com/tada5hi/rapiq/commit/dddb246a31a946a4bba29024fc094d9a8f5f6efd))
* let key resolvers serve any source ([#1073](https://github.com/tada5hi/rapiq/issues/1073)) ([a682353](https://github.com/tada5hi/rapiq/commit/a68235322b5ff5a728e5096c24ed3084430fad33))
* register key resolvers by schema and read keys relative to it ([#1077](https://github.com/tada5hi/rapiq/issues/1077)) ([6829a51](https://github.com/tada5hi/rapiq/commit/6829a510a9f472bfd590458c265396a6750de52e))


### Bug Fixes

* **adapter-drizzle:** extend a baseline relation with condition operands ([#1071](https://github.com/tada5hi/rapiq/issues/1071)) ([b1dd091](https://github.com/tada5hi/rapiq/commit/b1dd0916f571bc7e20397a9113262e4aa2f9d039))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0
  * peerDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0
    * @rapiq/adapter-kit bumped from ^2.6.0 to ^0.1.0
    * @rapiq/adapter-memory bumped from ^2.6.0 to ^2.7.0

## [2.6.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.5.1...adapter-drizzle-v2.6.0) (2026-12-04)


### Features

* **adapter-drizzle:** add assertSchemaMatchesTable and correct the fields hook docs ([#1021](https://github.com/tada5hi/rapiq/issues/1021)) ([91a8948](https://github.com/tada5hi/rapiq/commit/91a8948134c4eeaceb90705ab9753f769e8203c2))
* keyed relations over key-value side tables ([#1016](https://github.com/tada5hi/rapiq/issues/1016)) ([580b469](https://github.com/tada5hi/rapiq/commit/580b469d17661a3410a18bd64f9af4c365cc0435))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0
  * peerDependencies
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0

## [2.5.1](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.5.0...adapter-drizzle-v2.5.1) (2026-11-23)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1
  * peerDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1

## [2.5.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.4.1...adapter-drizzle-v2.5.0) (2026-11-21)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0
  * peerDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0

## [2.4.1](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.4.0...adapter-drizzle-v2.4.1) (2026-11-11)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1
  * peerDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1

## [2.4.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.3.0...adapter-drizzle-v2.4.0) (2026-09-23)


### Features

* parse and transport groups and aggregates ([#946](https://github.com/tada5hi/rapiq/issues/946)) ([f5f2b8f](https://github.com/tada5hi/rapiq/commit/f5f2b8f20a19d93a2eb38faf3a3ca735c180d32e))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.3.0 to ^2.4.0
  * peerDependencies
    * @rapiq/core bumped from ^2.3.0 to ^2.4.0

## [2.3.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.2.0...adapter-drizzle-v2.3.0) (2026-09-22)


### Features

* **adapter-sql:** render anchored operators as LIKE on every dialect ([#937](https://github.com/tada5hi/rapiq/issues/937)) ([082e914](https://github.com/tada5hi/rapiq/commit/082e914081c05ea0aaf401eff8ea11fe64b58b00)), closes [#934](https://github.com/tada5hi/rapiq/issues/934)


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 21 updates ([#933](https://github.com/tada5hi/rapiq/issues/933)) ([9bfc9d0](https://github.com/tada5hi/rapiq/commit/9bfc9d0fe4a9f2146562555d78f1e7e8e9aa5e28))
* read date filter operands as instants in every adapter ([#943](https://github.com/tada5hi/rapiq/issues/943)) ([f38cb26](https://github.com/tada5hi/rapiq/commit/f38cb26696ffa9de1ee1344b06898bb1a11ff5d5))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.2.0 to ^2.3.0
  * peerDependencies
    * @rapiq/core bumped from ^2.2.0 to ^2.3.0

## [2.2.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.1.0...adapter-drizzle-v2.2.0) (2026-08-16)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.1.0 to ^2.2.0
  * peerDependencies
    * @rapiq/core bumped from ^2.1.0 to ^2.2.0

## [2.1.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.0.0...adapter-drizzle-v2.1.0) (2026-08-12)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0 to ^2.1.0
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0 to ^2.1.0

## [2.0.0](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.0.0-beta.20...adapter-drizzle-v2.0.0) (2026-08-11)


### Miscellaneous Chores

* release 2.0.0 ([f71d633](https://github.com/tada5hi/rapiq/commit/f71d633c43031d9f1b6134ebe5775c74ad8b59f3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.20 to ^2.0.0
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.20 to ^2.0.0

## [2.0.0-beta.20](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.0.0-beta.19...adapter-drizzle-v2.0.0-beta.20) (2026-08-10)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.19 to ^2.0.0-beta.20

## [2.0.0-beta.19](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.0.0-beta.18...adapter-drizzle-v2.0.0-beta.19) (2026-08-07)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.18 to ^2.0.0-beta.19

## [2.0.0-beta.18](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.0.0-beta.17...adapter-drizzle-v2.0.0-beta.18) (2026-08-06)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.17 to ^2.0.0-beta.18

## [2.0.0-beta.17](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.0.0-beta.16...adapter-drizzle-v2.0.0-beta.17) (2026-08-05)


### ⚠ BREAKING CHANGES

* a key path containing a `__proto__`, `constructor` or `prototype` segment now raises a typed ParseError instead of being accepted.

### Bug Fixes

* close the pre-GA release blockers ([#883](https://github.com/tada5hi/rapiq/issues/883)) ([e652be7](https://github.com/tada5hi/rapiq/commit/e652be70385495e7c287375074f6227e305e4094))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.16 to ^2.0.0-beta.17

## [2.0.0-beta.16](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.0.0-beta.15...adapter-drizzle-v2.0.0-beta.16) (2026-08-04)


### Miscellaneous Chores

* **adapter-drizzle:** Synchronize rapiq versions


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.15 to ^2.0.0-beta.16

## [2.0.0-beta.15](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.0.0-beta.14...adapter-drizzle-v2.0.0-beta.15) (2026-08-03)


### ⚠ BREAKING CHANGES

* and()/or() on an empty receiver wrap the injected conditions in a nested group instead of adopting them directly; a replace-merge against such a tree now throws FILTERS_NOT_FLAT.

### Bug Fixes

* close the pre-GA audit gaps in code and docs ([#871](https://github.com/tada5hi/rapiq/issues/871)) ([72923b0](https://github.com/tada5hi/rapiq/commit/72923b08aa8050a4c5a425d2b891d1f84fc67083))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.14 to ^2.0.0-beta.15

## [2.0.0-beta.14](https://github.com/tada5hi/rapiq/compare/adapter-drizzle-v2.0.0-beta.13...adapter-drizzle-v2.0.0-beta.14) (2026-08-02)


### Features

* add drizzle adapter (@rapiq/adapter-drizzle) ([#862](https://github.com/tada5hi/rapiq/issues/862)) ([c0db671](https://github.com/tada5hi/rapiq/commit/c0db67159d0dad41d952e6b08fa5d493c651c5fe))


### Bug Fixes

* **adapters:** cross-backend drift fixes from the architecture audit ([#865](https://github.com/tada5hi/rapiq/issues/865)) ([d54c80f](https://github.com/tada5hi/rapiq/commit/d54c80f52e6f7996e18e9666c85f67cb50986792))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14
  * peerDependencies
    * @rapiq/core bumped from ^2.0.0-beta.13 to ^2.0.0-beta.14
