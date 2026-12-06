/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

export {
    PrismaAdapter,
    WhereRenderer,
    buildOrderBy,
    buildPrismaArgs,
    buildSelection,
    collectRelationPaths,
    mergeArgs,
} from './adapter';
export type {
    Args,
    ExecuteOptions,
    FiltersAdapterOptions,
    PrismaAdapterClientOptions,
    PrismaAdapterExplicitOptions,
    PrismaAdapterOptions,
    PrismaAdapterOutput,
    Selection,
    Where,
} from './adapter';
export * from './errors';
export { keyRelationResolver } from './key-value';
export type { KeyRelationResolverOptions } from './key-value';
export type {
    PrismaKeyContext,
    PrismaKeyFragment,
    PrismaKeyLoad,
    PrismaKeyLoaded,
    PrismaKeyResolver,
} from './keys';
export * from './metadata';
export * from './provider';
export * from './schema';
