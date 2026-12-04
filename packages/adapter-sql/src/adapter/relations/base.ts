/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { RelationAliasFn } from '../../helpers';
import type { IKeyValueSourceRegistry, KeyValueGate  } from '@rapiq/core';
import { AdapterError, composeKeyValueGates } from '@rapiq/core';
import { buildRelationAlias, splitFirst } from '../../helpers';
import type { SqlKeyValueSourceBase } from '../key-value';
import type { IRelationsAdapter, RelationAddOptions, RelationsAdapterBaseOptions } from './types';

export abstract class RelationsBaseAdapter implements IRelationsAdapter {
    /**
     * joins
     *
     * [alias].project.user.name
     *
     * JOIN xxx.yyy as yyy
     *
     * { path: "xxx.zzz", name: "zzz" }[]
     * @protected
     */
    protected value : {
        path: string,
        name: string,
        executed?: boolean,
        /**
         * Explicitly requested via `include`/`relations` (vs. only
         * traversed by a field/filter/sort path). See {@link RelationAddOptions}.
         */
        include?: boolean,
        /**
         * A projection field directly picks a column of this relation,
         * so its fieldset governs the selection even under an explicit
         * include (#847). See {@link RelationAddOptions}.
         */
        projected?: boolean,
    }[];

    protected relationAlias : RelationAliasFn;

    protected keyValueSourceRegistry : IKeyValueSourceRegistry<SqlKeyValueSourceBase> | undefined;

    /**
     * Included relations a key-value mount serves: loaded from the
     * key-value table, never joined.
     */
    protected keyValueRelations : string[];

    /**
     * The deferred key gates of the included relations a key-value
     * mount serves, by relation.
     */
    protected keyValueGates : Map<string, KeyValueGate>;

    // -----------------------------------------------------------

    protected constructor(options: RelationsAdapterBaseOptions = {}) {
        this.value = [];
        this.keyValueRelations = [];
        this.keyValueGates = new Map();
        this.relationAlias = options.relationAlias ?? buildRelationAlias;
    }

    // -----------------------------------------------------------

    /**
     * @experimental
     */
    setKeyValueSourceRegistry(registry: IKeyValueSourceRegistry<SqlKeyValueSourceBase> | undefined) {
        this.keyValueSourceRegistry = registry;
    }

    /**
     * The included relations a key-value mount serves (see
     * `KeyValueMount.relation`).
     *
     * @experimental
     */
    getKeyValueRelations() : string[] {
        return [...this.keyValueRelations];
    }

    /**
     * The deferred key gate an included relation a key-value mount
     * serves was added with (`Relation.keyValueGate`), if any.
     *
     * @experimental
     */
    getKeyValueGate(relation: string) : KeyValueGate | undefined {
        return this.keyValueGates.get(relation);
    }

    // -----------------------------------------------------------

    /**
     * Join alias for a relation path (e.g. `role.realm` ->
     * `r4_role_5_realm`).
     * The single derivation point shared by join application and the
     * field references built by the fields/filters/sort adapters.
     */
    buildAlias(path: string) : string {
        return this.relationAlias(path);
    }

    /**
     * Whether a dotted field prefix refers to a chain of relations.
     * Backends with entity metadata override this so dotted non-relation
     * paths (e.g. embedded columns such as `profile.firstName`) render
     * against their parent alias instead of registering a join; the
     * default treats every prefix as a relation, matching schemaless
     * SQL usage.
     */
    isRelationPath(_path: string) : boolean {
        return true;
    }

    // -----------------------------------------------------------

    clear() {
        this.value = [];
        this.keyValueRelations = [];
        this.keyValueGates.clear();
    }

    // -----------------------------------------------------------

    /**
     * Apply the accumulated state to a backend target.
     * Fragment-emitting backends have nothing to apply.
     */
    execute() : void {}

    // -----------------------------------------------------------

    add(relation: string, options: RelationAddOptions = {}) {
        const include = options.include ?? false;

        // a relation a key-value mount serves is loaded from its table,
        // never joined.
        if (this.keyValueSourceRegistry && this.keyValueSourceRegistry.isRelation(relation)) {
            // a traversal (an array operator interior in a hand-built
            // query, e.g. `elemMatch('attributes', ...)`) would render
            // against an alias that is never joined: refused rather than
            // answered with a join that did not happen.
            if (!include) {
                throw AdapterError.featureUnsupported('relations:key-value-join');
            }

            if (!this.keyValueRelations.includes(relation)) {
                this.keyValueRelations.push(relation);
            }

            // an include accumulated over several queries (`clear: false`)
            // keeps only the keys every gate lets through, as
            // `Relations.merge` does for the gates of one collection.
            if (options.keyValueGate) {
                this.keyValueGates.set(
                    relation,
                    composeKeyValueGates(this.keyValueGates.get(relation), options.keyValueGate)!,
                );
            }

            return true;
        }

        // a served relation has no relation below it: a hand-built
        // query reaching past it is refused rather than joined.
        if (this.keyValueSourceRegistry && this.keyValueSourceRegistry.isRelationKey(relation)) {
            throw AdapterError.featureUnsupported('relations:key-value-child');
        }

        let path : string | undefined;
        let last : string | undefined = relation;

        while (last) {
            let relationName: string;

            [relationName, last] = splitFirst(last);

            path = path ?
                `${path}.${relationName}` :
                relationName;

            // A field pick belongs to the relation that owns the column —
            // the terminal path — never to the traversed prefixes: a
            // `role.realm.name` pick narrows `role.realm`, not `role`.
            const projected = !last && (options.projected ?? false);

            const existing = this.value.find((join) => join.path === path);

            if (existing) {
                // A path already registered by a field/filter/sort traversal
                // is upgraded to an explicit include when re-added as one;
                // never downgrade an existing include. Same for direct picks.
                if (include) {
                    existing.include = true;
                }

                if (projected) {
                    existing.projected = true;
                }

                continue;
            }

            this.value.push({
                path,
                name: relationName,
                include,
                projected,
            });
        }

        return true;
    }

    has(name: string) {
        return this.value.some((join) => join.path === name);
    }

    /**
     * Canonical relation paths (parents included), e.g. ['items', 'items.realm'].
     */
    getPaths() : string[] {
        return this.value.map((join) => join.path);
    }

    /**
     * The relation paths explicitly requested via `include`/`relations`,
     * not those only traversed by a field/filter/sort path.
     */
    getIncludedPaths() : string[] {
        return this.value
            .filter((join) => join.include)
            .map((join) => join.path);
    }
}
