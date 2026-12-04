/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '../../filters';
import type { Field } from './module';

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
     * The key gate of a whole-prefix read (`attributes`, with
     * `'attributes.*'` allowed): a condition over the key name, every leaf
     * naming the field `ITSELF` (`$this`), which stands for one key below
     * the prefix (`app.theme`). A loaded key is exposed only when it
     * satisfies the condition. It gates which keys the read exposes, never
     * a row or a value: that is the value gate ({@link valueGate}).
     *
     * The answer of the governing schema's fields hook for the name
     * `'<prefix>.*'`; never client-supplied, and never encoded onto the
     * wire. No adapter applies a key gate yet, so the parsers refuse a
     * whole-prefix read whose hook answers with one.
     */
    readonly keyGate?: ICondition | undefined;

    accept<R>(visitor: IFieldVisitor<R>): R;
}
