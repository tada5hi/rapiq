/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IRelationsAdapter, RelationAddOptions } from '../relations';

/**
 * What a sub-adapter lends `buildColumn()`: its root alias, the
 * relations it registers traversed paths with and its two hooks.
 */
export type ColumnBuildContext = {
    rootAlias: string | undefined,
    relations: IRelationsAdapter,
    escapeField: (field: string) => string,
    resolveFieldName: (name: string, relationPath?: string) => string,
};

export type ColumnBuildOptions = {
    /**
     * How the relation the path traverses is registered.
     */
    relation?: RelationAddOptions,

    /**
     * Register the relation the path traverses (default: true). A
     * column built only to compare against built ones registers none.
     */
    register?: boolean,

    /**
     * Alias a mapped column to its property name, so the row keeps the
     * key an unmapped column produces (selection columns only).
     */
    alias?: boolean,
};

export type ResolvedColumn = {
    /**
     * The escaped column, with its alias when it has one.
     */
    column: string,

    /**
     * The escaped property name a mapped selection column is aliased to.
     */
    alias?: string,
};
