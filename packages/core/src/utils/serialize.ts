/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { destr } from 'destr';

/**
 * Write a value as text: a boolean, a number, `null` and `undefined` as
 * their literal, anything else as JSON, in which a `RegExp` and a
 * `BigInt` are written as a JSON string (`serialize(5n)` is `'"5"'`).
 * `deserialize` reads a boolean, a number, `null`, `undefined` and JSON
 * back as the value written, but a `RegExp` or a `BigInt` only as that
 * string (`'5'`, not `5n`).
 *
 * @throws TypeError for a value JSON cannot write (a cyclic object).
 */
export function serialize(input: unknown) : string {
    if (typeof input === 'boolean') {
        return input ? 'true' : 'false';
    }

    if (typeof input === 'undefined') {
        return 'undefined';
    }

    if (input === null) {
        return 'null';
    }

    if (typeof input === 'number') {
        return `${input}`;
    }

    return JSON.stringify(input, (_key, value) => {
        if (value instanceof RegExp) {
            return value.toString();
        }

        if (typeof value === 'bigint') {
            return value.toString();
        }

        return value;
    });
}

/**
 * Read text written by `serialize` (or any JSON) back into a value
 * with `destr`: a JSON literal parses, a `__proto__` or `constructor`
 * key is dropped, and text that is no JSON (`'John'`, `'007'`) stays
 * the string it is. A non-string passes unchanged.
 */
export function deserialize<T = any>(input: any) : T {
    return destr(input);
}
