/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '../errors';
import { toIssuePath } from '../utils';
import {
    getWildcardPrefix,
    isFreeFormKeyValid,
    isWildcardKey,
    isWildcardPrefixValid,
} from '../utils/wildcard';
import type { ObjectLiteral } from '../types';
import type {
    ComputedKey,
    ComputedKeyOptions,
    KeyDeclaration,
    RemoteKey,
    RemoteKeyOptions,
} from './types';

/**
 * The brand of a key declaration, shared by every copy of the package.
 */
const KEY_DECLARATION = Symbol.for('@rapiq/core/key-declaration');

/**
 * Refuse a name that is neither one undotted key (`fullName`) nor a
 * wildcard prefix (`'weather.*'`): a dotted name addresses a relation
 * path.
 */
function assertKeyDeclarationName(name: string) : void {
    const valid = isWildcardKey(name) ?
        isWildcardPrefixValid(getWildcardPrefix(name)!) :
        isFreeFormKeyValid(name) && toIssuePath(name).length === 1;

    if (!valid) {
        throw AdapterError.featureUnsupported(
            'key-declaration:name',
            `The declared key ${JSON.stringify(name)} is neither an undotted key nor a wildcard prefix ('<prefix>.*').`,
        );
    }
}

function declare<T extends KeyDeclaration>(declaration: Omit<T, typeof KEY_DECLARATION>) : T {
    assertKeyDeclarationName(declaration.name);

    Object.defineProperty(declaration, KEY_DECLARATION, { value: true });

    // a list the application keeps cannot change the declaration.
    for (const name of ['requires', 'reference'] as const) {
        const value = (declaration as Record<string, unknown>)[name];

        if (Array.isArray(value)) {
            (declaration as Record<string, unknown>)[name] = Object.freeze([...value]);
        }
    }

    return Object.freeze(declaration) as T;
}

/**
 * Declare a key computed from the columns of its records, the same
 * object for every adapter: `name` is the key (`fullName`), or
 * `'<prefix>.*'` for a map of keys below `prefix`, in which case
 * `compute` answers the map (`{ contact, label }`). The adapter reads
 * the columns `requires` names with the records (and drops them again
 * when the request did not ask for them), then mounts what `compute`
 * answers for each record. Without `filter` no filter reads the key
 * (`filters:key-resolver`, a 400); with one, the adapter asks it for the
 * condition a filter leaf on the key stands for (see
 * {@link ComputedKeyOptions.filter}).
 */
export function computedKey<RECORD extends ObjectLiteral = ObjectLiteral>(
    options: ComputedKeyOptions<RECORD>,
) : ComputedKey<RECORD> {
    return declare<ComputedKey<RECORD>>({ ...options, kind: 'computed' });
}

/**
 * Declare a key read from another source, the same object for every
 * adapter: `name` is the key (`temperature`), or `'<prefix>.*'` for a
 * map of keys below `prefix`. The adapter reads the `reference` columns
 * of the records (default: `id`, on every adapter), calls `fetch` once
 * per relation path with the distinct references (values for one
 * column, one object per distinct combination for several) and mounts
 * the value its `Map` holds for the
 * reference of each record (a map of keys below the prefix for a prefix
 * name). A remote value is only known after the records were read, so
 * no filter reads the key (`filters:key-resolver`, a 400).
 */
export function remoteKey(options: RemoteKeyOptions) : RemoteKey {
    return declare<RemoteKey>({ ...options, kind: 'remote' });
}

/**
 * Whether `input` is a key declaration (`computedKey()`, `remoteKey()`),
 * of this or another copy of the package.
 */
export function isKeyDeclaration(input: unknown) : input is KeyDeclaration {
    return typeof input === 'object' &&
        input !== null &&
        (input as Record<symbol, unknown>)[KEY_DECLARATION] === true;
}
