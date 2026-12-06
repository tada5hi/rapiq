/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '../../errors';
import type { ObjectLiteral } from '../../types';
import { isObject, toIssuePath } from '../../utils';
import {
    getWildcardPrefix,
    isFreeFormKeyValid,
    isWildcardKey,
    isWildcardPrefixValid,
} from '../../utils/wildcard';
import type { KeyMount, KeyProjection } from '../mount';
import {
    assertKeyMountOverlap,
    flatKeyMount,
    isKeyMountName,
    prefixKeyMount,
} from '../mount';
import type { SchemaKey } from '../types';
import type { KeyResolverBase } from './types';

/**
 * The mount of a key name: one flat property, or a map under the prefix
 * of a `'<prefix>.*'` name. A name that is neither one undotted key
 * (`fullName`) nor a wildcard prefix (`'weather.*'`) addresses a relation
 * path: a server configuration fault
 * (`featureUnsupported('key-resolver:name')`).
 */
function createMount(name: string) : KeyMount {
    const valid = isWildcardKey(name) ?
        isWildcardPrefixValid(getWildcardPrefix(name)!) :
        isFreeFormKeyValid(name) && toIssuePath(name).length === 1;

    if (!valid) {
        throw AdapterError.featureUnsupported(
            'key-resolver:name',
            `The key ${JSON.stringify(name)} is neither an undotted key nor a wildcard prefix ('<prefix>.*').`,
        );
    }

    return isWildcardKey(name) ?
        prefixKeyMount(getWildcardPrefix(name)!) :
        flatKeyMount([name]);
}

/**
 * Mount `value`, the value of the key for `entity`, restricted to the
 * selected names and without the excluded ones: a flat name without a
 * value as `null`, a prefix as a map of its selected keys.
 */
export function applyValue(
    mount: KeyMount,
    entity: ObjectLiteral,
    projection: KeyProjection,
    value: unknown,
    round: WeakSet<ObjectLiteral> | undefined,
) : void {
    // no prototype: a key such as `__proto__` stays an own property.
    const values : Record<string, unknown> = Object.create(null);

    if (typeof mount.prefix === 'undefined') {
        for (const name of projection.names || []) {
            values[name] = value ?? null;
        }
    } else if (isObject(value)) {
        for (const [name, item] of Object.entries(value)) {
            const selected = !projection.names || projection.names.includes(name);
            const excluded = !!projection.excluded && projection.excluded.includes(name);

            if (selected && !excluded) {
                values[name] = item;
            }
        }
    }

    mount.apply(entity, values, round);
}

/**
 * The {@link KeyResolverBase} of the key name `name` (see
 * {@link createMount}).
 */
export function defineKeyResolverBase(name: string) : KeyResolverBase {
    const mount = createMount(name);

    return {
        keyMount: mount,
        has: (key: SchemaKey) => isKeyMountName(mount, key.name),
        // another resolver of its schema serving one of its names
        // (`featureUnsupported('key-resolver:overlap')`); an overlap of
        // two other resolvers is theirs to refuse.
        validate: (resolvers: readonly { keyMount?: KeyMount }[]) => {
            for (const resolver of resolvers) {
                if (resolver.keyMount && resolver.keyMount !== mount) {
                    assertKeyMountOverlap([mount, resolver.keyMount]);
                }
            }
        },
    };
}
