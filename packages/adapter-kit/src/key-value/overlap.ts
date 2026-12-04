/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '@rapiq/core';
import type { KeyValueMount } from './mount';
import type { KeyValueOwnedMount } from './types';

/**
 * Two sources of one owner serving one name, or a source serving a
 * name its owner stores itself, is a server configuration fault, not a
 * client error.
 */
function overlap() : AdapterError {
    return AdapterError.featureUnsupported('key-value:overlap');
}

/**
 * Refuse a collision among the mounts of one owner, one per source
 * entry. Entries are told apart by position, never by mount identity:
 * two entries sharing one mount instance collide like any two.
 */
function assertGroup(mounts: KeyValueMount[]) : void {
    const others = (index: number) => mounts.filter((_, position) => position !== index);

    mounts.forEach((mount, index) => {
        // only a name its own mount also answers is a public name, and
        // only a public name another mount answers too collides.
        // Collisions among names no mount enumerates surface when a key
        // is resolved.
        for (const name of mount.names ?? []) {
            if (typeof mount.resolve(name) === 'undefined') {
                continue;
            }

            const shared = others(index).some((other) => typeof other.resolve(name) !== 'undefined');

            if (shared) {
                throw overlap();
            }
        }

        // a prefix mount serves its prefix as a whole: another mount
        // answering the prefix itself, or serving the same prefix, would
        // split one key between two sources.
        const { prefix } = mount;

        if (typeof prefix === 'undefined') {
            return;
        }

        const split = others(index).some((other) => typeof other.resolve(prefix) !== 'undefined' || other.prefix === prefix);

        if (split) {
            throw overlap();
        }
    });
}

/**
 * Refuse sources of one owner that serve one name
 * (`featureUnsupported('key-value:overlap')`): two flat mounts listing
 * a name, a flat mount listing a prefix of another, or two mounts of
 * one prefix. Each item is one source, even when two share a mount
 * instance; an owner an item lists twice counts once.
 */
export function assertKeyValueOverlap(items: KeyValueOwnedMount[]) : void {
    const groups = new Map<unknown, KeyValueMount[]>();

    for (const item of items) {
        for (const owner of new Set(item.owners)) {
            const group = groups.get(owner);

            if (group) {
                group.push(item.mount);
            } else {
                groups.set(owner, [item.mount]);
            }
        }
    }

    for (const group of groups.values()) {
        assertGroup(group);
    }
}

/**
 * Refuse a mount serving a name its owner stores itself (a column or a
 * relation of the owner, `names`)
 * (`featureUnsupported('key-value:overlap')`): a name the mount
 * resolves, or the prefix of a prefix mount, which would take over the
 * column or the relation of that name.
 */
export function assertKeyValueNames(mount: KeyValueMount, names: string[]) : void {
    for (const name of names) {
        if (name === mount.prefix || typeof mount.resolve(name) !== 'undefined') {
            throw overlap();
        }
    }
}
