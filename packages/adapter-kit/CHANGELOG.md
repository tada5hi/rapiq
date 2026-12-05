# Changelog

## [0.1.0](https://github.com/tada5hi/rapiq/compare/adapter-kit-v2.6.0...adapter-kit-v0.1.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* replace KeyRead with ScopedKey and exclude with excluded. Replace KeyResolverRead.read with KeyClaim.key and getKeyReads with getKeyClaims.

### Features

* **adapter-memory:** resolve keys through key resolvers in adapter-memory, adapter-prisma and adapter-drizzle ([#1058](https://github.com/tada5hi/rapiq/issues/1058)) ([34ef5ec](https://github.com/tada5hi/rapiq/commit/34ef5eca4980becbc3974213d3a90f5b507bd911))
* **core:** add the key resolver seam and @rapiq/adapter-kit ([#1055](https://github.com/tada5hi/rapiq/issues/1055)) ([dbdaea6](https://github.com/tada5hi/rapiq/commit/dbdaea6969577e2d496def0674e89ebe21de1997))


### Miscellaneous Chores

* release 2.0.0 ([f71d633](https://github.com/tada5hi/rapiq/commit/f71d633c43031d9f1b6134ebe5775c74ad8b59f3))


### Code Refactoring

* clarify key resolver APIs and isolate TypeScript checks ([#1062](https://github.com/tada5hi/rapiq/issues/1062)) ([de28105](https://github.com/tada5hi/rapiq/commit/de281054328cae0133ee2504cdf9c675548191c1))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @rapiq/core bumped from ^2.6.0 to ^3.0.0
  * peerDependencies
    * @rapiq/core bumped from ^2.6.0 to ^3.0.0
