# Changelog

## [0.2.9](https://github.com/tada5hi/rapiq/compare/cache-v0.2.8...cache-v0.2.9) (2026-12-14)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0
  * peerDependencies
    * @rapiq/core bumped from ^2.11.0 to ^2.12.0

## [0.2.8](https://github.com/tada5hi/rapiq/compare/cache-v0.2.7...cache-v0.2.8) (2026-12-11)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0
  * peerDependencies
    * @rapiq/core bumped from ^2.10.0 to ^2.11.0

## [0.2.7](https://github.com/tada5hi/rapiq/compare/cache-v0.2.6...cache-v0.2.7) (2026-12-11)


### Features

* **core:** add a bigint field type ([#1115](https://github.com/tada5hi/rapiq/issues/1115)) ([398f7bf](https://github.com/tada5hi/rapiq/commit/398f7bfb61ec7378cb6e17470e0fb507eba246bc))
* declare a type per schema field and cast filter values by it ([#1113](https://github.com/tada5hi/rapiq/issues/1113)) ([3fa93ea](https://github.com/tada5hi/rapiq/commit/3fa93eaeb9e2a1ddafd426f202654b031d6ff2ff))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.9.0 to ^2.10.0
  * peerDependencies
    * @rapiq/core bumped from ^2.9.0 to ^2.10.0

## [0.2.6](https://github.com/tada5hi/rapiq/compare/cache-v0.2.5...cache-v0.2.6) (2026-12-08)


### Features

* **core:** let a schema name the columns every read fetches ([#1108](https://github.com/tada5hi/rapiq/issues/1108)) ([3d012c8](https://github.com/tada5hi/rapiq/commit/3d012c836f0d946888ebf87f3cf5b1917c61d54c))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0
  * peerDependencies
    * @rapiq/core bumped from ^2.8.1 to ^2.9.0

## [0.2.5](https://github.com/tada5hi/rapiq/compare/cache-v0.2.4...cache-v0.2.5) (2026-12-07)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1
  * peerDependencies
    * @rapiq/core bumped from ^2.8.0 to ^2.8.1

## [0.2.4](https://github.com/tada5hi/rapiq/compare/cache-v0.2.3...cache-v0.2.4) (2026-12-07)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0
  * peerDependencies
    * @rapiq/core bumped from ^2.7.0 to ^2.8.0

## [0.2.3](https://github.com/tada5hi/rapiq/compare/cache-v0.2.2...cache-v0.2.3) (2026-12-06)


### Features

* **core:** add the key resolver seam and @rapiq/adapter-kit ([#1055](https://github.com/tada5hi/rapiq/issues/1055)) ([dbdaea6](https://github.com/tada5hi/rapiq/commit/dbdaea6969577e2d496def0674e89ebe21de1997))
* **core:** admit wildcard keys in allow-lists ([#1051](https://github.com/tada5hi/rapiq/issues/1051)) ([e53ddf3](https://github.com/tada5hi/rapiq/commit/e53ddf3905e297185339e3a866c9a5abb2c5c1c4))
* register key resolvers by schema and read keys relative to it ([#1077](https://github.com/tada5hi/rapiq/issues/1077)) ([6829a51](https://github.com/tada5hi/rapiq/commit/6829a510a9f472bfd590458c265396a6750de52e))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0
  * peerDependencies
    * @rapiq/core bumped from ^2.6.0 to ^2.7.0

## [0.2.2](https://github.com/tada5hi/rapiq/compare/cache-v0.2.1...cache-v0.2.2) (2026-12-04)


### Features

* keyed relations over key-value side tables ([#1016](https://github.com/tada5hi/rapiq/issues/1016)) ([580b469](https://github.com/tada5hi/rapiq/commit/580b469d17661a3410a18bd64f9af4c365cc0435))
* serve fields from key-value side tables ([#1013](https://github.com/tada5hi/rapiq/issues/1013)) ([370f7e0](https://github.com/tada5hi/rapiq/commit/370f7e043872f4ee6ffb09d605899f330b5770aa))


### Bug Fixes

* close config footguns and small gate bugs from the audit ([#1024](https://github.com/tada5hi/rapiq/issues/1024)) ([7f8d839](https://github.com/tada5hi/rapiq/commit/7f8d839179f96dd09bec35583b52ed3fe558c425)), closes [#1019](https://github.com/tada5hi/rapiq/issues/1019)
* close the remaining audit follow-ups from [#1019](https://github.com/tada5hi/rapiq/issues/1019) ([#1026](https://github.com/tada5hi/rapiq/issues/1026)) ([bc0a459](https://github.com/tada5hi/rapiq/commit/bc0a459cea908509427eddd60baf5023d0f81a32))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0
  * peerDependencies
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0

## [0.2.1](https://github.com/tada5hi/rapiq/compare/cache-v0.2.0...cache-v0.2.1) (2026-11-23)


### Bug Fixes

* **core:** gate array operator interiors and targets through the schema policy ([#1007](https://github.com/tada5hi/rapiq/issues/1007)) ([14b1284](https://github.com/tada5hi/rapiq/commit/14b128410d141f3af50b73a6ce07612c66c315ae)), closes [#1005](https://github.com/tada5hi/rapiq/issues/1005)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1
  * peerDependencies
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1

## [0.2.0](https://github.com/tada5hi/rapiq/compare/cache-v0.1.1...cache-v0.2.0) (2026-11-21)


### ⚠ BREAKING CHANGES

* **cache:** recover from a failed invalidation ([#999](https://github.com/tada5hi/rapiq/issues/999))

### Features

* **cache:** recover from a failed invalidation ([#999](https://github.com/tada5hi/rapiq/issues/999)) ([7ce1f08](https://github.com/tada5hi/rapiq/commit/7ce1f08afe521b4b698b7ade7f43ff64c5e53f18))
* **core:** gate relation filters and sorts by the schema's allowed relations ([#1003](https://github.com/tada5hi/rapiq/issues/1003)) ([2d10824](https://github.com/tada5hi/rapiq/commit/2d108244150ee119d5bb04f33d70ccd2cf6ea653))


### Bug Fixes

* **cache:** route remember failures through the guarded error report ([#1004](https://github.com/tada5hi/rapiq/issues/1004)) ([bb45864](https://github.com/tada5hi/rapiq/commit/bb458642cf252065426ef048a467e607ce65cadd))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0
  * peerDependencies
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0

## [0.1.1](https://github.com/tada5hi/rapiq/compare/cache-v0.1.0...cache-v0.1.1) (2026-11-11)


### Features

* **cache:** adoption follow-ups for rememberQuery, the typeorm entry and the redis driver ([#991](https://github.com/tada5hi/rapiq/issues/991)) ([1234394](https://github.com/tada5hi/rapiq/commit/123439486b4d11c8c25918b384270dc6d26517e5))

## 0.1.0 (2026-11-11)


### Features

* add @rapiq/cache and @rapiq/cache-redis ([#954](https://github.com/tada5hi/rapiq/issues/954)) ([a56259e](https://github.com/tada5hi/rapiq/commit/a56259e7c8e22375059ab85eeaf7d41e2166308c))


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 6 updates ([#981](https://github.com/tada5hi/rapiq/issues/981)) ([42f8543](https://github.com/tada5hi/rapiq/commit/42f85434fd01eea32669db598a1bb6ae498b9bf5))


### Miscellaneous Chores

* release 2.0.0 ([f71d633](https://github.com/tada5hi/rapiq/commit/f71d633c43031d9f1b6134ebe5775c74ad8b59f3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1
  * peerDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1
