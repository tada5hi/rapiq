/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    flatKeyMount,
    isFreeFormKeyValid,
    isWildcardPrefixValid,
    prefixKeyMount,
    toIssuePath,
} from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';

import type { KeyValueOperand, KeyValueSource, KeyValueSourceOptions } from './types';

/**
 * The refusal of two key-value sources of one schema serving the key
 * `name` (`featureUnsupported('key-value:overlap')`), for the overlap
 * check of the storage resolvers (`assertKeyMountOverlap()` of
 * `@rapiq/core`).
 */
export function refuseKeyValueOverlap(name: string) : AdapterError {
    return AdapterError.featureUnsupported(
        'key-value:overlap',
        `Two key-value sources of one schema serve the key ${JSON.stringify(name)}.`,
    );
}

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
 * `keys` (`flatKeyMount()`) or of `prefix`
 * (`prefixKeyMount()`), the `name` / `value` columns, the filter
 * column defaulting to the value column, `decode`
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

    // a key-value source refuses its names with its own ids, before the
    // mount of core would.
    for (const name of hasKeys ? options.keys as string[] : []) {
        if (!isFreeFormKeyValid(name) || toIssuePath(name).length !== 1) {
            throw AdapterError.featureUnsupported(
                'key-value:key',
                `The key-value key ${JSON.stringify(name)} is no valid undotted key.`,
            );
        }
    }

    if (hasPrefix && !isWildcardPrefixValid(options.prefix as string)) {
        throw AdapterError.featureUnsupported(
            'key-value:prefix',
            `The key-value prefix ${JSON.stringify(options.prefix)} is no valid wildcard prefix.`,
        );
    }

    const valueColumn = options.valueColumn || 'value';

    return {
        mount: hasKeys ?
            flatKeyMount(options.keys as string[]) :
            prefixKeyMount(options.prefix as string),
        keyColumn: options.keyColumn || 'name',
        valueColumn,
        filterColumn: options.filterColumn || valueColumn,
        condition: options.condition,
        decode: options.decode ?? ((row) => row[valueColumn]),
        encode: options.encode ?? ((operand) => encodeKeyValueOperand(operand)),
    };
}
