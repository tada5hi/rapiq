/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { parseField } from '../helpers';
import type { IRelationsAdapter, RelationAddOptions } from './relations';

type ColumnBuildContext = {
    rootAlias: string | undefined,
    relations: IRelationsAdapter,
    escapeField: (field: string) => string,
    resolveFieldName: (name: string, relationPath?: string) => string,
};

/**
 * Build the escaped column reference of a property path, as the fields,
 * filters and sorts adapters do: split it at the relation boundary,
 * register the relation it traverses (with `relation` options), map the
 * property name to its column and escape both parts.
 *
 * @internal
 */
export function buildColumn(
    input: string,
    context: ColumnBuildContext,
    relation: RelationAddOptions = {},
) : string {
    const output = parseField(
        input,
        context.rootAlias,
        (path) => context.relations.buildAlias(path),
        (path) => context.relations.isRelationPath(path),
    );

    if (output.relation) {
        context.relations.add(output.relation, relation);
    }

    const name = context.resolveFieldName(output.name, output.relation);

    if (output.prefix) {
        return `${context.escapeField(output.prefix)}.${context.escapeField(name)}`;
    }

    return context.escapeField(name);
}
