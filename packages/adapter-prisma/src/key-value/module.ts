/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { BaseKeyRelationResolver } from '@rapiq/adapter-kit';
import type { ObjectLiteral } from '@rapiq/core';
import type { Where } from '../adapter/types';
import type { PrismaKeyContext, PrismaKeyResolver } from '../keys';
import type { KeyRelationResolverOptions } from './types';

/**
 * A key resolver of `@rapiq/adapter-prisma` over the `(name, value)`
 * rows of a to-many relation of a model (see {@link keyRelationResolver}):
 * a filter leaf renders as a relation filter (`some` / `none`).
 */
class KeyRelationResolver<
    ROW extends ObjectLiteral = ObjectLiteral,
> extends BaseKeyRelationResolver<PrismaKeyContext, Where, ROW> {
    constructor(options: KeyRelationResolverOptions<ROW>) {
        super(options);
    }

    protected renderExists(interior: Where | true, negated: boolean) : Where {
        return { [this.relation]: { [negated ? 'none' : 'some']: interior === true ? {} : interior } };
    }

    protected renderKeyEquals(field: string, stored: string) : Where {
        return { [field]: stored };
    }

    protected renderValueEquals(field: string, path: string, value: unknown, fold: boolean, context: PrismaKeyContext) : Where {
        return { [field]: { equals: value, ...context.buildMode(path, fold, [value]) } };
    }

    protected renderValuePresent(field: string) : Where {
        return { [field]: { not: null } };
    }
}

/**
 * Serve keys from the `(name, value)` rows of a to-many relation of the
 * records (`relation`): the flat names `keys` (`locale`, a requested
 * name without a row mounts `null`) or every key below the wildcard
 * `prefix` (`attributes` for `'attributes.*'`, mounted as a map), on
 * every record of the schema it is registered under
 * (`defineKeyResolvers()`) a query reaches: the root of a query on it and
 * each relation path reaching it (`user.locale`); register it under
 * every schema whose records hold the relation. A filter
 * on a served key renders as a relation filter (`eq`, `ne`, `in`, `nin`
 * and null checks); a selected one adds the relation to the selection
 * and is mounted by `complete()`.
 */
export function keyRelationResolver<ROW extends ObjectLiteral = ObjectLiteral>(
    options: KeyRelationResolverOptions<ROW>,
) : PrismaKeyResolver {
    return new KeyRelationResolver(options);
}
