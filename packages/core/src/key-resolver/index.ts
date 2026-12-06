/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

export {
    assertKeyMountOverlap,
    encodeReference,
    flatKeyMount,
    isKeyMap,
    isKeyMountName,
    prefixKeyMount,
    projectKeyRead,
} from './mount';
export type { KeyMount, KeyProjection } from './mount';
export * from './generic';
export { assertKeyUsage, resolveKey } from './resolve';
export type * from './resolve/types';
export { createQuerySchemaNameLookup, createQuerySchemaLookup, readQuerySchemaStamp } from './schema';
export type * from './schema/types';
export { defineKeyResolvers } from './module';
export * from './types';
