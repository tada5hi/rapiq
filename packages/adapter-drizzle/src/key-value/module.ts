/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { BaseKeyRelationResolver } from '@rapiq/adapter-kit';
import type { ObjectLiteral } from '@rapiq/core';
import type { Where } from '../adapter/types';
import type { DrizzleKeyContext, DrizzleKeyResolver } from '../keys';
import type { KeyRelationResolverOptions } from './types';

/**
 * A key resolver of `@rapiq/adapter-drizzle` over the `(name, value)`
 * rows of a `many` relation of a table (see {@link keyRelationResolver}):
 * a filter leaf renders as a relation filter, negated by `NOT`.
 */
class KeyRelationResolver<
    ROW extends ObjectLiteral = ObjectLiteral,
> extends BaseKeyRelationResolver<DrizzleKeyContext, Where, ROW> {
    constructor(options: KeyRelationResolverOptions<ROW>) {
        super(options);
    }

    protected renderExists(interior: Where | true, negated: boolean) : Where {
        const exists = { [this.relation]: interior };

        return negated ? { NOT: exists } : exists;
    }

    protected renderKeyEquals(field: string, stored: string) : Where {
        return { [field]: { eq: stored } };
    }

    protected renderValueEquals(field: string, path: string, value: unknown, fold: boolean, context: DrizzleKeyContext) : Where {
        return { [field]: context.buildEquality(path, value, fold) };
    }

    protected renderValuePresent(field: string) : Where {
        return { [field]: { isNotNull: true } };
    }
}

/**
 * Serve keys from the `(name, value)` rows of a `many` relation of the
 * records (`relation`): the flat names `keys` (`locale`, a requested
 * name without a row mounts `null`) or every key below the wildcard
 * `prefix` (`attributes` for `'attributes.*'`, mounted as a map), on
 * every record of the schema it is registered under
 * (`defineKeyResolvers()`) a query reaches: the root of a query on it and
 * each relation path reaching it (`user.locale`); register it under every
 * schema whose records hold the relation. A filter on a served key
 * renders as a relation filter (`eq`, `ne`, `in`, `nin` and null
 * checks); a selected one adds the relation to `with` and is mounted by
 * `complete()`.
 */
export function keyRelationResolver<ROW extends ObjectLiteral = ObjectLiteral>(
    options: KeyRelationResolverOptions<ROW>,
) : DrizzleKeyResolver {
    return new KeyRelationResolver(options);
}
