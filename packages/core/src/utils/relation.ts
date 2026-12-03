/*
 * Copyright (c) 2021-2022.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Relations } from '../parameter';

export function isPathAllowed(
    path: string,
    allowed?: Relations | string[],
) : boolean {
    if (typeof allowed === 'undefined') {
        return true;
    }

    if (Array.isArray(allowed)) {
        return allowed.includes(
            path,
        );
    }

    return allowed.value.some((include) => include.name === path);
}

/**
 * Whether the relation list `declared` names the root relation `name`,
 * directly or as the first hop of a declared path (`name.child`).
 */
export function isPathDeclared(name: string, declared: string[]) : boolean {
    return declared.some((entry) => entry === name || entry.startsWith(`${name}.`));
}
