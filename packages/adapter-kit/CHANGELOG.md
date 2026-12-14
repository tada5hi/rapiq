# Changelog

## [0.1.6](https://github.com/tada5hi/rapiq/compare/adapter-kit-v0.1.5...adapter-kit-v0.1.6) (2026-12-14)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
  * peerDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0

## [0.1.5](https://github.com/tada5hi/rapiq/compare/adapter-kit-v0.1.4...adapter-kit-v0.1.5) (2026-12-11)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
  * peerDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0

## [0.1.4](https://github.com/tada5hi/rapiq/compare/adapter-kit-v0.1.3...adapter-kit-v0.1.4) (2026-12-11)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.9.0 to ^2.10.0
  * peerDependencies
    * @rapiq/core bumped from ^2.9.0 to ^2.10.0

## [0.1.3](https://github.com/tada5hi/rapiq/compare/adapter-kit-v0.1.2...adapter-kit-v0.1.3) (2026-12-08)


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

## [0.1.2](https://github.com/tada5hi/rapiq/compare/adapter-kit-v0.1.1...adapter-kit-v0.1.2) (2026-12-07)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
  * peerDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1

## [0.1.1](https://github.com/tada5hi/rapiq/compare/adapter-kit-v0.1.0...adapter-kit-v0.1.1) (2026-12-07)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
  * peerDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0

## [0.1.0](https://github.com/tada5hi/rapiq/compare/adapter-kit-v2.6.0...adapter-kit-v0.1.0) (2026-12-06)


### Features

* **adapter-memory:** resolve keys through key resolvers in adapter-memory, adapter-prisma and adapter-drizzle ([#1058](https://github.com/tada5hi/rapiq/issues/1058)) ([34ef5ec](https://github.com/tada5hi/rapiq/commit/34ef5eca4980becbc3974213d3a90f5b507bd911))
* add findMany and findManyAndCount runners to the typeorm, prisma and drizzle adapters ([#1070](https://github.com/tada5hi/rapiq/issues/1070)) ([7e5aff9](https://github.com/tada5hi/rapiq/commit/7e5aff9490e28ed6f3e01c89720d2f5843b56e9e))
* **core:** add the key resolver seam and @rapiq/adapter-kit ([#1055](https://github.com/tada5hi/rapiq/issues/1055)) ([dbdaea6](https://github.com/tada5hi/rapiq/commit/dbdaea6969577e2d496def0674e89ebe21de1997))
* declare portable key resolvers on the schema and filter them through conditions ([#1078](https://github.com/tada5hi/rapiq/issues/1078)) ([625ae77](https://github.com/tada5hi/rapiq/commit/625ae7791b26856cb6d34d9700a2aee11638c0b6))
* let a key load reference several columns and fetch on every adapter ([#1076](https://github.com/tada5hi/rapiq/issues/1076)) ([dddb246](https://github.com/tada5hi/rapiq/commit/dddb246a31a946a4bba29024fc094d9a8f5f6efd))
* let key resolvers serve any source ([#1073](https://github.com/tada5hi/rapiq/issues/1073)) ([a682353](https://github.com/tada5hi/rapiq/commit/a68235322b5ff5a728e5096c24ed3084430fad33))
* register key resolvers by schema and read keys relative to it ([#1077](https://github.com/tada5hi/rapiq/issues/1077)) ([6829a51](https://github.com/tada5hi/rapiq/commit/6829a510a9f472bfd590458c265396a6750de52e))


### Bug Fixes

* **core:** stop resolving a relation path below an unknown segment ([#1080](https://github.com/tada5hi/rapiq/issues/1080)) ([69dade5](https://github.com/tada5hi/rapiq/commit/69dade5b31e6a253f066884caf77e6ff105016c4))


### Miscellaneous Chores

* release 2.0.0 ([f71d633](https://github.com/tada5hi/rapiq/commit/f71d633c43031d9f1b6134ebe5775c74ad8b59f3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0
  * peerDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0
