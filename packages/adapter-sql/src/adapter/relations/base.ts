/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyResolverRegistry } from '@rapiq/adapter-kit';
import type { RelationAliasFn } from '../../helpers';
import { AdapterError } from '@rapiq/core';
import { buildRelationAlias, splitFirst } from '../../helpers';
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
        /**
         * A field names the relation itself. See {@link RelationAddOptions}.
         */
        whole?: boolean,
        /**
         * Registered by condition operands only. See
         * {@link RelationAddOptions}.
         */
        operand?: boolean,
    }[];

    protected relationAlias : RelationAliasFn;

    protected keyResolverRegistry : KeyResolverRegistry<any, any> | undefined;

    // -----------------------------------------------------------

    protected constructor(options: RelationsAdapterBaseOptions = {}) {
        this.value = [];
        this.relationAlias = options.relationAlias ?? buildRelationAlias;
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

    /**
     * Whether the field path `path` names a relation itself
     * (`fields: ['user']`) rather than a column: such a field hydrates
     * the whole relation, as every adapter reads it (#1075). The default
     * knows no relation by an undotted name; backends with metadata or a
     * schema override it.
     */
    isRelationName(_path: string) : boolean {
        return false;
    }

    // -----------------------------------------------------------

    clear() {
        this.value = [];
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

        // a key a resolver claims is no relation: a traversal of one (an
        // array operator interior in a hand-built query, e.g.
        // `elemMatch('attributes', ...)`) would render against an alias
        // that is never joined, so it is refused rather than answered
        // with a join that did not happen. An include of one is refused
        // before (`assertKeyUsage()`).
        if (this.keyResolverRegistry && this.keyResolverRegistry.resolve(relation).resolver) {
            throw AdapterError.featureUnsupported('relations:key-resolver-join');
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
            const whole = !last && (options.whole ?? false);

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

                if (whole) {
                    existing.include = true;
                    existing.whole = true;
                }

                if (!options.operand) {
                    existing.operand = false;
                }

                continue;
            }

            this.value.push({
                path,
                name: relationName,
                include: include || whole,
                projected,
                ...(whole ? { whole } : {}),
                operand: options.operand === true,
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
     * The relation paths only condition operands traverse (rapiq#830),
     * parents included.
     *
     * @experimental
     */
    getOperandPaths() : string[] {
        return this.value
            .filter((join) => join.operand)
            .map((join) => join.path);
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
     * Whether a field names the relation at `path` itself, so it is
     * hydrated whole (#1075).
     *
     * @internal
     */
    isWhole(path: string) : boolean {
        return this.value.some((join) => join.path === path && !!join.whole);
    }

    /**
     * Whether a field names any relation itself (#1075).
     *
     * @internal
     */
    hasWhole() : boolean {
        return this.value.some((join) => !!join.whole);
    }
}
