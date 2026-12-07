/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { parseField } from '../../helpers';
import type { ColumnBuildContext, ColumnBuildOptions, ResolvedColumn } from './types';

/**
 * Build the escaped column reference of a property path, as the fields,
 * filters and sorts adapters do: split it at the relation boundary,
 * register the relation it traverses, map the property name to its
 * column (`resolveFieldName`) and escape both parts. With `alias`, a
 * mapped column is aliased to its property name (`alias` holds the
 * escaped name): mapping changes the physical column, never the row
 * shape.
 *
 * @internal
 */
export function resolveColumn(
    input: string,
    context: ColumnBuildContext,
    options: ColumnBuildOptions = {},
) : ResolvedColumn {
    const output = parseField(
        input,
        context.rootAlias,
        (path) => context.relations.buildAlias(path),
        (path) => context.relations.isRelationPath(path),
    );

    if (output.relation && (options.register ?? true)) {
        context.relations.add(output.relation, options.relation ?? {});
    }

    const name = context.resolveFieldName(output.name, output.relation);

    const column = output.prefix ?
        `${context.escapeField(output.prefix)}.${context.escapeField(name)}` :
        context.escapeField(name);

    if (options.alias && name !== output.name) {
        const alias = context.escapeField(output.name);

        return { column: `${column} as ${alias}`, alias };
    }

    return { column };
}

/**
 * The rendered column of `resolveColumn()`.
 *
 * @internal
 */
export function buildColumn(
    input: string,
    context: ColumnBuildContext,
    options: ColumnBuildOptions = {},
) : string {
    return resolveColumn(input, context, options).column;
}
