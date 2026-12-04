/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * Check whether the input is a thenable (a Promise or any object or
 * function with a `then` method), the answer of an asynchronous hook.
 */
export function isPromiseLike<T = unknown>(input: unknown) : input is PromiseLike<T> {
    return (
        input !== null &&
        (typeof input === 'object' || typeof input === 'function') &&
        'then' in input &&
        typeof input.then === 'function'
    );
}
