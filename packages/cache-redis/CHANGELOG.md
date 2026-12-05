# Changelog

## [0.2.0](https://github.com/tada5hi/rapiq/compare/cache-redis-v0.1.4...cache-redis-v0.2.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* replace KeyRead with ScopedKey and exclude with excluded. Replace KeyResolverRead.read with KeyClaim.key and getKeyReads with getKeyClaims.

### Code Refactoring

* clarify key resolver APIs and isolate TypeScript checks ([#1062](https://github.com/tada5hi/rapiq/issues/1062)) ([de28105](https://github.com/tada5hi/rapiq/commit/de281054328cae0133ee2504cdf9c675548191c1))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/cache bumped from ^0.2.2 to ^0.3.0
    * @rapiq/core bumped from ^2.6.0 to ^3.0.0
  * peerDependencies
    * @rapiq/cache bumped from ^0.2.2 to ^0.3.0

## [0.1.4](https://github.com/tada5hi/rapiq/compare/cache-redis-v0.1.3...cache-redis-v0.1.4) (2026-12-04)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/cache bumped from ^0.2.1 to ^0.2.2
    * @rapiq/core bumped from ^2.5.1 to ^2.6.0
  * peerDependencies
    * @rapiq/cache bumped from ^0.2.1 to ^0.2.2

## [0.1.3](https://github.com/tada5hi/rapiq/compare/cache-redis-v0.1.2...cache-redis-v0.1.3) (2026-11-23)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/cache bumped from ^0.2.0 to ^0.2.1
    * @rapiq/core bumped from ^2.5.0 to ^2.5.1
  * peerDependencies
    * @rapiq/cache bumped from ^0.2.0 to ^0.2.1

## [0.1.2](https://github.com/tada5hi/rapiq/compare/cache-redis-v0.1.1...cache-redis-v0.1.2) (2026-11-21)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/cache bumped from ^0.1.1 to ^0.2.0
    * @rapiq/core bumped from ^2.4.1 to ^2.5.0
  * peerDependencies
    * @rapiq/cache bumped from ^0.1.1 to ^0.2.0

## [0.1.1](https://github.com/tada5hi/rapiq/compare/cache-redis-v0.1.0...cache-redis-v0.1.1) (2026-11-11)


### Features

* **cache:** adoption follow-ups for rememberQuery, the typeorm entry and the redis driver ([#991](https://github.com/tada5hi/rapiq/issues/991)) ([1234394](https://github.com/tada5hi/rapiq/commit/123439486b4d11c8c25918b384270dc6d26517e5))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/cache bumped from ^0.1.0 to ^0.1.1
  * peerDependencies
    * @rapiq/cache bumped from ^0.1.0 to ^0.1.1

## 0.1.0 (2026-11-11)


### Features

* add @rapiq/cache and @rapiq/cache-redis ([#954](https://github.com/tada5hi/rapiq/issues/954)) ([a56259e](https://github.com/tada5hi/rapiq/commit/a56259e7c8e22375059ab85eeaf7d41e2166308c))


### Miscellaneous Chores

* release 2.0.0 ([f71d633](https://github.com/tada5hi/rapiq/commit/f71d633c43031d9f1b6134ebe5775c74ad8b59f3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.4.0 to ^2.4.1
