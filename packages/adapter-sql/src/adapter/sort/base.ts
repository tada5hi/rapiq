import type { ISortsAdapter } from './types';
/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyResolverRegistry } from '@rapiq/adapter-kit';
import type { SortDirection } from '@rapiq/core';
import { AdapterError } from '@rapiq/core';
import type { ColumnBuildContext } from '../column';
import { buildColumn } from '../column';
import type { RelationsBaseAdapter } from '../relations';

export abstract class SortsBaseAdapter implements ISortsAdapter {
    protected relations: RelationsBaseAdapter;

    protected value : Record<string, `${SortDirection}`>;

    protected keyResolverRegistry : KeyResolverRegistry<any, any> | undefined;

    // -----------------------------------------------------------

    protected constructor(
        relations: RelationsBaseAdapter,
    ) {
        this.relations = relations;
        this.value = {};
    }

    // -----------------------------------------------------------

    clear() {
        this.value = {};
    }

    // -----------------------------------------------------------

    protected abstract rootAlias() : string | undefined;

    protected abstract escapeField(field: string) : string;

    /**
     * Resolve a parsed field name to the identifier the database knows.
     * Backends with column metadata override this to map property names
     * to column names (e.g. `realmId` -> `realm_id`); the default is the
     * identity, matching schemaless SQL usage.
     *
     * @param name the property path after the relation path: the last
     *   segment, or a dotted path when its prefix is no relation (an
     *   embedded column such as `profile.firstName`)
     * @param relationPath dotted relation prefix, if any
     */
    resolveFieldName(name: string, _relationPath?: string) : string {
        return name;
    }

    /**
     * Apply the accumulated state to a backend target.
     * Fragment-emitting backends have nothing to apply.
     */
    execute() : void {}

    /**
     * What `buildColumn()` reads of this adapter.
     *
     * @internal
     */
    protected columnContext() : ColumnBuildContext {
        return {
            rootAlias: this.rootAlias(),
            relations: this.relations,
            escapeField: (field) => this.escapeField(field),
            resolveFieldName: (name, relationPath) => this.resolveFieldName(name, relationPath),
        };
    }

    // -----------------------------------------------------------

    /**
     * Share the key resolvers of the root adapter.
     *
     * @experimental
     */
    setKeyResolverRegistry(keyResolverRegistry: KeyResolverRegistry<any, any> | undefined) {
        this.keyResolverRegistry = keyResolverRegistry;
    }

    /**
     * A key a key resolver claims has no column to order by and is
     * refused (`featureUnsupported('sorts:key-resolver')`, traced at the
     * key), as `execute()` refuses it before the walk.
     */
    add(input: string, value: `${SortDirection}`) {
        if (this.keyResolverRegistry && this.keyResolverRegistry.resolve(input).resolver) {
            throw AdapterError.keyResolverUnsupported('sorts', input);
        }

        const name = this.normalizeField(input);

        this.value[name] = value;
    }

    /**
     * Escaped ORDER BY entries, e.g. ['"user"."age" DESC'].
     */
    getOrderBy() : string[] {
        const keys = Object.keys(this.value);
        const output : string[] = [];

        for (const key_ of keys) {
            const key = key_ as string;

            output.push(`${key} ${this.value[key]}`);
        }

        return output;
    }

    /**
     * The escaped ORDER BY columns, without their directions.
     *
     * @internal
     */
    getOrderByColumns() : string[] {
        return Object.keys(this.value);
    }

    protected normalizeField(input: string) {
        return buildColumn(input, this.columnContext());
    }
}

/**
 * @deprecated use {@link SortsBaseAdapter}. Removed in 3.0.
 */
export const SortBaseAdapter = SortsBaseAdapter;

// eslint-disable-next-line @tada5hi/type-declaration-location -- Preserve the merged public value and type.
export type SortBaseAdapter = SortsBaseAdapter;
