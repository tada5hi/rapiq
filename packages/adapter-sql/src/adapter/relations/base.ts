/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyResolverSet } from '@rapiq/adapter-kit';
import type { RelationAliasFn } from '../../helpers';
import type { IKeyResolver } from '@rapiq/core';
import { AdapterError } from '@rapiq/core';
import { buildRelationAlias, splitFirst } from '../../helpers';
import type { KeyResolverRead } from '../keys';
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

    protected keyResolvers : KeyResolverSet<any, any> | undefined;

    /**
     * Included relation paths a key resolver claims as a key: loaded by
     * the resolver, never joined.
     */
    protected keyIncludes : KeyResolverRead[];

    // -----------------------------------------------------------

    protected constructor(options: RelationsAdapterBaseOptions = {}) {
        this.value = [];
        this.keyIncludes = [];
        this.relationAlias = options.relationAlias ?? buildRelationAlias;
    }

    // -----------------------------------------------------------

    /**
     * Share the key resolvers of the root adapter.
     *
     * @experimental
     */
    setKeyResolvers(keys: KeyResolverSet<any, any> | undefined) {
        this.keyResolvers = keys;
    }

    /**
     * The included relation paths a key resolver claims as a key, each
     * read whole by its resolver.
     *
     * @internal
     */
    getKeyIncludes() : KeyResolverRead[] {
        return this.keyIncludes.map((item) => ({ ...item, read: { ...item.read } }));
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
        this.keyIncludes = [];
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

        // a relation path a key resolver claims as a key is loaded by
        // the resolver, never joined.
        const claimed = this.keyResolvers ? this.keyResolvers.resolve(relation) : undefined;

        if (claimed && claimed.resolver) {
            // a traversal (an array operator interior in a hand-built
            // query, e.g. `elemMatch('attributes', ...)`) would render
            // against an alias that is never joined: refused rather than
            // answered with a join that did not happen.
            if (!include) {
                throw AdapterError.featureUnsupported('relations:key-resolver-join');
            }

            // an include of a claimed key below a relation (a hand-built
            // `user.attributes`) never joins the relation its load needs
            // the parent key of: refused rather than answered with nothing.
            if (claimed.key.scope.length > 0) {
                throw AdapterError.featureUnsupported('relations:key-resolver');
            }

            this.addKeyInclude(claimed.resolver, claimed.key);

            return true;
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
     *
     * @internal
     */
    getIncludedPaths() : string[] {
        return this.value
            .filter((join) => join.include)
            .map((join) => join.path);
    }

    /**
     * Record an include a key resolver claims, once per resolver and key.
     *
     * @internal
     */
    protected addKeyInclude(
        resolver: IKeyResolver<any, any, any>,
        key: { scope: string, name: string },
    ) : void {
        const existing = this.keyIncludes.some((item) => item.resolver === resolver &&
            item.read.scope === key.scope &&
            item.read.name === key.name);

        if (!existing) {
            this.keyIncludes.push({ resolver, read: { scope: key.scope, name: key.name } });
        }
    }
}
