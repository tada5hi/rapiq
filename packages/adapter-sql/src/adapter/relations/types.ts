/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { RelationAliasFn } from '../../helpers';
import type { ISubAdapter } from '../types';

export type RelationAddOptions = {
    /**
     * Whether the relation was explicitly requested (`include`/`relations`)
     * rather than only traversed by a field/filter/sort path. Explicit
     * includes are hydrated by backends that materialize an object graph
     * (e.g. `@rapiq/adapter-typeorm`), a join-for-filter is not.
     */
    include?: boolean,

    /**
     * Whether a projection field directly picks a column of this relation
     * (set by the fields adapter for non-excluded, non-operand picks).
     * A relation with direct picks is projected sparsely by its fieldset
     * even when `include`d; only pick-free includes hydrate the whole
     * subtree (#847). Applies to the terminal relation path only, never
     * to the traversed prefixes.
     */
    projected?: boolean,

    /**
     * A field names the relation itself (`fields: ['user']`): the
     * relation is hydrated whole, as a pick-free include is, whatever
     * columns of it the fieldset picks besides (#1075). Implies
     * `include`.
     */
    whole?: boolean,

    /**
     * Registered by a field condition operand (rapiq#830). A relation
     * only condition operands traverse is fetch plumbing; a runner
     * removes it from the records again.
     *
     * @experimental
     */
    operand?: boolean,
};

export interface IRelationsAdapter extends ISubAdapter {
    add(input: string, options?: RelationAddOptions): void;

    buildAlias(path: string): string;

    isRelationPath(path: string): boolean;

    /**
     * Whether the field path `path` names a relation itself rather than
     * a column (#1075). Optional: an adapter without it reads every
     * undotted field as a column.
     */
    isRelationName?(path: string): boolean;
}

export type JoinRelationFn = (
    relation: string,
    alias?: string,
) => boolean;

export type RelationsAdapterBaseOptions = {
    /**
     * Join and select relations.
     */
    joinAndSelect?: boolean,

    /**
     * Derive the join alias for a relation path
     * (e.g. `role.realm` -> `r4_role_5_realm`).
     * Field references in filters/sort/fields resolve against the
     * same derivation, so it must be injected once, on the relations
     * adapter shared by all sub-adapters.
     */
    relationAlias?: RelationAliasFn
};

export type RelationsAdapterOptions = RelationsAdapterBaseOptions & {
    join?: JoinRelationFn,

    /**
     * Whether a field path names a relation itself (`fields: ['user']`)
     * rather than a column. See `RelationsBaseAdapter.isRelationName`.
     */
    isRelationName?: (path: string) => boolean,

};
