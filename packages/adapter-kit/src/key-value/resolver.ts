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
    MaybeAsync,
    ObjectLiteral,
    ScopedKey,
} from '@rapiq/core';
import type { KeyLoaded } from '../keys';
import { mountKeyValueRows } from './apply';
import { isKeyValueMountName } from './mount/module';
import { selectKeyValueReads } from './select';
import type { KeyValueLoad, KeyValueSelection, KeyValueSource } from './types';

/**
 * The backend-independent half of a key resolver serving the rows of a
 * key-value source: which keys it claims (the names of its mount, in
 * the scopes it serves), which loads a record read needs
 * (`selectKeyValueReads()`) and how the rows of a load mount onto the
 * records of its scope. A backend adds the scopes it serves, the filter
 * fragment, the loads in its own form (each a `KeyValueLoad`) and the
 * reference a row points at.
 */
export abstract class BaseKeyValueResolver<
    CONTEXT = unknown,
    FRAGMENT = unknown,
    LOAD extends KeyValueLoad = KeyValueLoad,
    ROW extends ObjectLiteral = ObjectLiteral,
> implements IKeyResolver<CONTEXT, FRAGMENT, LOAD[], KeyLoaded<LOAD>> {
    readonly source: KeyValueSource<ROW>;

    protected constructor(source: KeyValueSource<ROW>) {
        this.source = source;
    }

    /**
     * Whether the rows hang off the records `scope` addresses.
     */
    abstract serves(scope: string, context: CONTEXT): boolean;

    abstract filter(key: ScopedKey, condition: ConditionPlan, context: CONTEXT): FRAGMENT;

    /**
     * The loads of the selections a record read needs, in the backend's
     * form.
     */
    protected abstract buildLoads(selections: KeyValueSelection[], context: CONTEXT): LOAD[];

    /**
     * The reference a row points at (its foreign key).
     */
    protected abstract referenceOfRow(row: ObjectLiteral): unknown;

    has(key: ScopedKey, context: CONTEXT) : boolean {
        return isKeyValueMountName(this.source.mount, key.name) &&
            this.serves(key.scope, context);
    }

    planLoads(request: KeyLoadRequest, context: CONTEXT) : LOAD[] {
        return this.buildLoads(
            selectKeyValueReads(this.source.mount, request, (scope) => this.serves(scope, context)),
            context,
        );
    }

    /**
     * Mount the rows of a load onto the records of its scope by its
     * selection: a flat name without a row as `null`, a prefix as a map
     * (extending one another load of the same round mounted, else
     * replacing it). A whole-prefix read mounts every loaded key: hiding
     * the keys its name suffix condition fails is the consumer's
     * post-fetch pass.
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
