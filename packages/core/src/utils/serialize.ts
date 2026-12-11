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
 * `BigInt` are written as a JSON string (`serialize(5n)` is `'"5"'`). A
 * value JSON has no text for (a symbol, a function) is written as
 * `'null'`, as JSON itself writes one inside an array.
 *
 * `deserialize` reads a boolean, a number, `null`, `undefined` and JSON
 * back as the value written, with these exceptions: a symbol or a
 * function comes back as `null`; a `RegExp` or a
 * `BigInt` comes back only as that string (`'5'`, not `5n`); a number
 * written with more than 16 digits (`serialize(1e16)` is
 * `'10000000000000000'`) comes back as that string, since `destr`
 * reads no number it could not keep exact; and a `__proto__` key of an
 * object is dropped.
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

    const output : string | undefined = JSON.stringify(input, (_key, value) => {
        if (value instanceof RegExp) {
            return value.toString();
        }

        if (typeof value === 'bigint') {
            return value.toString();
        }

        return value;
    });

    // JSON.stringify answers undefined for a symbol or a function at
    // the top level; JSON writes such a value as null everywhere else.
    return typeof output === 'string' ? output : 'null';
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
