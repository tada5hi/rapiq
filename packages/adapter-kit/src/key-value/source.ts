/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import { flatKeyValueMount, prefixKeyValueMount } from './mount';
import type { KeyValueOperand, KeyValueSource, KeyValueSourceOptions } from './types';

/**
 * The default `encode`: a string as it is, a finite number, a bigint or
 * a boolean as its string form; anything else is refused.
 *
 * @internal
 */
export function encodeKeyValueOperand(operand: unknown) : KeyValueOperand | undefined {
    if (typeof operand === 'string') {
        return { value: operand };
    }

    if (
        (typeof operand === 'number' && Number.isFinite(operand)) ||
        typeof operand === 'bigint' ||
        typeof operand === 'boolean'
    ) {
        return { value: String(operand) };
    }

    return undefined;
}

/**
 * Apply the defaults of a key-value source declaration: the mount of
 * `keys` (`flatKeyValueMount()`) or of `prefix`
 * (`prefixKeyValueMount()`), the `name` / `value` columns, `decode`
 * reading the value column and `encode` by
 * {@link encodeKeyValueOperand}. Declaring both `keys` and `prefix`, or
 * neither, is a configuration fault
 * (`featureUnsupported('key-value:keys-or-prefix')`), and so is a flat
 * key that is no undotted free-form key (`key-value:key`: `''`,
 * `app.theme`, `__proto__`, `a b`) or a prefix that is no valid wildcard
 * prefix (`key-value:prefix`).
 */
export function defineKeyValueSource<ROW extends ObjectLiteral = ObjectLiteral>(
    options: KeyValueSourceOptions<ROW>,
) : KeyValueSource<ROW> {
    const hasKeys = typeof options.keys !== 'undefined';
    const hasPrefix = typeof options.prefix !== 'undefined';

    if (hasKeys === hasPrefix) {
        throw AdapterError.featureUnsupported('key-value:keys-or-prefix');
    }

    const valueColumn = options.valueColumn || 'value';

    return {
        mount: hasKeys ?
            flatKeyValueMount(options.keys as string[]) :
            prefixKeyValueMount(options.prefix as string),
        keyColumn: options.keyColumn || 'name',
        valueColumn,
        condition: options.condition,
        decode: options.decode ?? ((row) => row[valueColumn]),
        encode: options.encode ?? ((operand) => encodeKeyValueOperand(operand)),
    };
}
