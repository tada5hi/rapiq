/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { MaybeAsync } from '../../../types';

/**
 * A request-bound gate over the keys of a key-value relation that only become
 * known once the entries are loaded (a whole-map read). Given query keys
 * (`<relation>.<key>`), it answers with the keys to keep. Bound by the
 * parser from the parent schema's fields hook, with the parse context;
 * never client-supplied, and never encoded onto the wire.
 *
 * The answer is synchronous whenever the bound hook is: only a hook
 * answering with a Promise yields a Promise here.
 *
 * The closure captures the context of the request that parsed it (the
 * actor, typically), so a parsed `Query` carrying one belongs to that
 * request: never reuse it, or cache it, across requests.
 */
export type RelationKeysValidator = (keys: string[]) => MaybeAsync<string[]>;

export interface IRelationVisitor<R> {
    visitRelation(expr: IRelation): R;
}

export interface IRelation {
    readonly name: string;

    /**
     * Deferred key gate of a key-value relation, see
     * {@link RelationKeysValidator}. Set by the parser for a root key-value
     * relation whose parent schema declares a fields `validate` /
     * `validateMany` hook; undefined otherwise. Backends call it on the
     * keys a whole-map read loaded (an include, or a fieldset of
     * exclusions only) before exposing them; keys the request named were
     * already gated at parse time.
     */
    readonly validateKeys?: RelationKeysValidator | undefined;

    accept<R>(visitor: IRelationVisitor<R>) : R;
}
