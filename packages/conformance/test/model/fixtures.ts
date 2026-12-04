/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { COLUMN_POOL } from './arbitrary';
import type { GraphModel, SchemaModel } from './types';

type SchemaOverrides = Partial<Omit<SchemaModel, 'allowed' | 'deny'>> & {
    allowed?: Partial<SchemaModel['allowed']>,
    deny?: Partial<SchemaModel['deny']>,
};

export type GraphOverrides = Partial<Record<'s0' | 's1' | 's2', SchemaOverrides>>;

/** An open schema (no allow-list, no hook) with every pool column, plus `overrides`. */
export function defineSchemaModel(name: string, overrides: SchemaOverrides = {}) : SchemaModel {
    return {
        name,
        columns: COLUMN_POOL,
        relations: {},
        keyValue: [],
        strict: false,
        batched: false,
        fieldsDefault: undefined,
        relationsAllowed: undefined,
        relationsDefault: undefined,
        filtersRelations: undefined,
        arrays: undefined,
        mapping: { fields: {}, filters: {} },
        ...overrides,
        allowed: {
            fields: undefined, 
            filters: undefined, 
            ...overrides.allowed, 
        },
        deny: {
            fields: [], 
            filters: [], 
            relations: [], 
            ...overrides.deny,
        },
    };
}

/**
 * The fixed graph of the hand-written cases:
 * s0 (root) -> owner: s1, items: s2, parent: s0, key-value `attributes`;
 * s1 -> parent: s0; s2 -> owner: s1.
 */
export function defineGraph(overrides: GraphOverrides = {}) : GraphModel {
    return {
        root: 's0',
        schemas: {
            s0: defineSchemaModel('s0', {
                relations: {
                    owner: 's1', 
                    items: 's2', 
                    parent: 's0', 
                },
                keyValue: ['attributes'],
                ...overrides.s0,
            }),
            s1: defineSchemaModel('s1', { relations: { parent: 's0' }, ...overrides.s1 }),
            s2: defineSchemaModel('s2', { relations: { owner: 's1' }, ...overrides.s2 }),
        },
    };
}
