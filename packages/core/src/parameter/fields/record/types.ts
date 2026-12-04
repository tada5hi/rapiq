/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { MaybeAsync } from '../../../types';
import type { ICondition } from '../../filters';
import type { Field } from './module';

/**
 * A request-bound gate over names that only become known once loaded:
 * the keys a whole-prefix read (`fields=attributes`, with
 * `'attributes.*'` allowed) returns. Given the loaded keys below the
 * prefix (`department`, `app.theme`), it answers with the keys to keep.
 * Bound by the parser from the governing schema's fields hook, with the
 * parse context; never client-supplied, and never encoded onto the wire.
 *
 * The answer is synchronous whenever the bound hook is: only a hook
 * answering with a Promise yields a Promise here.
 *
 * The closure captures the context of the request that parsed it (the
 * actor, typically), so a parsed `Query` carrying one belongs to that
 * request: never reuse it, or cache it, across requests.
 */
export type KeyGate = (names: string[]) => MaybeAsync<string[]>;

export interface IFieldVisitor<R> {
    visitField(expr: Field): R;
}

export interface IField {
    readonly name: string;

    readonly operator: string | undefined;

    /**
     * The field's value gate: the field is projected, but its value is
     * only visible on rows satisfying this condition. Set by a schema
     * `validate` / `validateMany` hook answering with an `ICondition`;
     * never client-supplied, and never encoded onto the wire.
     *
     * The condition constrains the VALUE of this one field, never the
     * row set: a gated field never removes a row at any level. The SQL
     * backends cannot express that (a selection must stay a bare column
     * for entity hydration), so they project the column unconditionally
     * and the value gate is applied after the fetch;
     * `@rapiq/adapter-memory` honours it while projecting.
     *
     * Optional for an `IField` implemented before it existed, which
     * carries the value gate as {@link condition}: read
     * `valueGate ?? condition` from an arbitrary `IField`.
     */
    readonly valueGate?: ICondition | undefined;

    /**
     * The value gate under its former name.
     *
     * @deprecated use {@link valueGate}; removed in v3 (#1052).
     */
    readonly condition?: ICondition | undefined;

    /**
     * Key gate of a whole-prefix read (see {@link KeyGate}).
     * Set by the parser on a field naming a wildcard prefix
     * (`attributes`, with `'attributes.*'` allowed) when the governing
     * schema declares a fields `validate` / `validateMany` hook;
     * undefined otherwise. A backend calls it on the keys it loaded
     * below the prefix before exposing them; keys the request named were
     * gated at parse time.
     */
    readonly keyGate?: KeyGate | undefined;

    accept<R>(visitor: IFieldVisitor<R>): R;
}
