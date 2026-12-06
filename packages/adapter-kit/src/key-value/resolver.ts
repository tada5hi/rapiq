/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ConditionPlan,
    IKeyResolver,
    KeyLoadRequest,
    KeyLoaded,
    KeyValueMount,
    KeyValueSelection,
    MaybeAsync,
    ObjectLiteral,
    SchemaKey,
} from '@rapiq/core';
import { isKeyValueMountName, selectKeyValueRead } from '@rapiq/core';
import { mountKeyValueRows } from './apply';
import type { KeyValueLoad, KeyValueSource } from './types';

/**
 * The backend-independent half of a key resolver serving the rows of a
 * key-value source: which keys it claims (the names of its mount, on the
 * records of the schema it is registered under), which load the records
 * at a relation path need (`selectKeyValueRead()`) and how the rows of a
 * load mount onto them. A backend adds the filter fragment, the load in
 * its own form (a `KeyValueLoad`) and the reference a row points at.
 */
export abstract class BaseKeyValueResolver<
    CONTEXT = unknown,
    FRAGMENT = unknown,
    LOAD extends KeyValueLoad = KeyValueLoad,
    ROW extends ObjectLiteral = ObjectLiteral,
> implements IKeyResolver<CONTEXT, FRAGMENT, LOAD[], KeyLoaded<LOAD>> {
    readonly source: KeyValueSource<ROW>;

    /**
     * The names the source serves (`IKeyResolver.keyMount`).
     */
    get keyMount() : KeyValueMount {
        return this.source.mount;
    }

    protected constructor(source: KeyValueSource<ROW>) {
        this.source = source;
    }

    abstract filter(key: SchemaKey, condition: ConditionPlan, context: CONTEXT): FRAGMENT;

    /**
     * The load of a selection, in the backend's form, for the records
     * the context's path reaches.
     */
    protected abstract buildLoad(selection: KeyValueSelection, context: CONTEXT): LOAD;

    /**
     * The reference a row points at (its foreign key).
     */
    protected abstract referenceOfRow(row: ObjectLiteral): unknown;

    has(key: SchemaKey) : boolean {
        return isKeyValueMountName(this.source.mount, key.name);
    }

    planLoads(request: KeyLoadRequest, context: CONTEXT) : LOAD[] {
        const selection = selectKeyValueRead(this.source.mount, request);

        return selection ? [this.buildLoad(selection, context)] : [];
    }

    /**
     * Mount the rows of a load onto its records by its selection: a flat
     * name without a row as `null`, a prefix as a map (extending one
     * another load of the same round mounted, else replacing it). A
     * whole-prefix read mounts every loaded key: hiding the keys its name
     * suffix condition fails is the consumer's post-fetch pass.
     */
    mount(entities: ObjectLiteral[], loaded: KeyLoaded<LOAD>) : MaybeAsync<void> {
        const { keyColumn } = this.source;

        mountKeyValueRows(entities, loaded.load.selection, loaded.rows, this.source.mount, {
            referenceOf: loaded.referenceOf,
            referenceOfRow: (row) => this.referenceOfRow(row),
            nameOfRow: (row) => row[keyColumn],
            decode: (row) => this.source.decode(row as ROW),
        }, loaded.round);

        return undefined;
    }
}
