/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FieldOperator, ObjectLiteral } from '@rapiq/core';

export type KeyValueOperand = {
    value: string,
    where?: Record<string, unknown>,
};

export type KeyValueMount = {
    /**
     * Maps a requested name to the stored key, or undefined when the
     * mount does not serve it.
     */
    resolve: (key: string) => string | undefined,
    /**
     * Writes the decoded values (name -> value) onto the entity.
     */
    apply: (entity: ObjectLiteral, values: Record<string, unknown>) => void,
    /**
     * The names the mount serves, when it is a closed set.
     */
    names?: string[],
};

export type KeyValueTableBase<ROW extends ObjectLiteral = ObjectLiteral> = {
    where?: Record<string, unknown>,
    mount: KeyValueMount,
    decode: (row: ROW) => unknown,
    encode: (operand: unknown, name: string) => KeyValueOperand | undefined,
    foreignKey: string,
    parentKey?: string,
    keyColumn?: string,
    valueColumn?: string,
};

export type KeyValueTable<ROW extends ObjectLiteral = ObjectLiteral> = KeyValueTableBase<ROW> & {
    table: string,
};

export type KeyValueResolved<T extends KeyValueTableBase = KeyValueTableBase> = {
    table: T,
    key: string,
    name: string,
};

export type KeyValueSelection<T extends KeyValueTableBase = KeyValueTableBase> = {
    table: T,
    /**
     * undefined = all rows under `where`
     */
    names: string[] | undefined,
};

export type KeyValueRowReader = {
    parentOf(record: ObjectLiteral): unknown,
    parentOfRow(row: ObjectLiteral): unknown,
    nameOfRow(row: ObjectLiteral): string,
};

export type KeyValueSelectField = {
    name: string,
    operator?: `${FieldOperator}`,
};
