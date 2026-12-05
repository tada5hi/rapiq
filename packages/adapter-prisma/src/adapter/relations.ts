/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IRelations } from '@rapiq/core';

/**
 * Canonical relation paths a query hydrates, parents included and
 * deduplicated, e.g. `['items', 'items.realm']`. A path a key resolver
 * claims (`claimed`, a prefix read whole) is no relation: it is left out,
 * together with anything below it.
 *
 * Unlike the SQL backends there are no join aliases to derive:
 * prisma addresses relations positionally through nested
 * `include`/`select`, so paths are all the selection needs.
 */
export function collectRelationPaths(
    relations: IRelations,
    claimed: (path: string) => boolean = () => false,
) : string[] {
    const output : string[] = [];

    for (const relation of relations.value) {
        const segments = relation.name.split('.');

        for (let i = 0; i < segments.length; i++) {
            const current = segments.slice(0, i + 1).join('.');

            if (claimed(current)) {
                break;
            }

            if (!output.includes(current)) {
                output.push(current);
            }
        }
    }

    return output;
}
