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
     * The per-row condition of the field: the field is projected, but its
     * value is only visible on rows satisfying this condition. Set by a
     * schema `validate` / `validateMany` hook answering with an
     * `ICondition`; never client-supplied, and never encoded onto the wire.
     *
     * The condition constrains the VALUE of this one field, never the
     * row set: a field carrying one never removes a row at any level. The
     * SQL backends cannot express that (a selection must stay a bare column
     * for entity hydration), so they project the column unconditionally
     * and the condition is applied after the fetch; `@rapiq/adapter-memory`
     * honours it while projecting.
     */
    readonly condition: ICondition | undefined;

    /**
     * Restricts which suffixes after `name.` a whole-prefix read returns:
     * `ITSELF` is one suffix (e.g. 'department' for attributes.department).
     *
     * A whole-prefix read (`attributes`, with `'attributes.*'` allowed)
     * returns every key below the prefix; with this condition it returns
     * only the keys whose suffix satisfies it, so
     * `not(eq(ITSELF, 'salary'))` hides `attributes.salary` and keeps
     * every other key. Every leaf names `ITSELF`. It never removes a row
     * or hides a value: that is {@link condition}.
     *
     * The answer of the governing schema's fields hook for the name
     * `'<prefix>.*'`; never client-supplied, and never encoded onto the
     * wire. It hides the keys below the prefix that fail it: the
     * consumer's post-fetch pass enforces it on the map at the field
     * (`@rapiq/adapter-memory`'s `applyFieldConditions`), whether a key
     * resolver mounted the map or it is a map column. A key resolver must
     * not drop a key by it that the pass keeps (a case-insensitive
     * collation would): the built-in ones load every key.
     */
    readonly nameSuffixCondition?: ICondition | undefined;

    /**
     * A column the schema requires (`fields.required`) that the fields
     * policy keeps from the client: the backends fetch it like any field,
     * so a caller running its own fetch (`execute()` and `hydrate()`) can
     * read it, and the post-fetch pass of the field conditions
     * (`@rapiq/adapter-memory`'s `applyFieldConditions`, run by every
     * `findMany()`) removes it from every row. Set by the parser only;
     * never client-supplied, and never encoded onto the wire.
     */
    readonly internal?: boolean;

    accept<R>(visitor: IFieldVisitor<R>): R;
}
