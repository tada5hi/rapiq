/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '../../errors';
import { FieldOperator } from '../../schema';
import type { ObjectLiteral } from '../../types';
import { normalizeKeyValueParent } from '../parent';
import type { KeyValueSource } from '../types';
import type {
    IKeyValueSourceRegistry,
    KeyValueResolved,
    KeyValueRowReader,
    KeyValueSelectField,
    KeyValueSelectOptions,
    KeyValueSelection,
    KeyValueSourceRegistryOptions,
} from './types';

/**
 * Two sources of one owner serving one name, or a source serving a
 * name its owner stores itself, is a server configuration fault, not
 * a client error.
 */
function overlap() : AdapterError {
    return AdapterError.featureUnsupported('key-value:overlap');
}

/**
 * The scope and the name of a dotted key below the root: the relation
 * path before the last dot and the segment after it. A key-value name
 * may carry dashes and colons, so the key grammar of `parseKey()` does
 * not apply.
 */
function splitScope(key: string) : [string, string] | undefined {
    const index = key.lastIndexOf('.');

    if (index <= 0 || index === key.length - 1) {
        return undefined;
    }

    return [key.substring(0, index), key.substring(index + 1)];
}

/**
 * The key-value sources of one adapter: name resolution per scope,
 * load selection and mounting.
 *
 * A source belongs to one or more owners (`ownersOf`), a scope (the
 * root `''` or a relation path) addresses one (`ownerAt`): a source
 * serves every scope addressing one of its owners. A nested mount
 * serves the root only.
 *
 * @experimental the registry API is for adapter authors and may change
 * in a minor release.
 */
export class KeyValueSourceRegistry<T extends KeyValueSource = KeyValueSource> implements IKeyValueSourceRegistry<T> {
    protected items: T[];

    protected owners: Map<T, unknown[]>;

    protected ownerAt: (scope: string) => unknown;

    constructor(items: T[], options: KeyValueSourceRegistryOptions<T> = {}) {
        const ownersOf = options.ownersOf ?? (() => ['']);

        this.ownerAt = options.ownerAt ?? ((scope: string) => scope);
        this.items = [...items];
        this.owners = new Map();

        const groups = new Map<unknown, T[]>();

        for (const item of this.items) {
            const owners = [...new Set(ownersOf(item))];

            this.owners.set(item, owners);

            for (const owner of owners) {
                const group = groups.get(owner);

                if (group) {
                    group.push(item);
                } else {
                    groups.set(owner, [item]);
                }
            }
        }

        for (const group of groups.values()) {
            this.assertGroup(group);
        }
    }

    /**
     * Refuse overlapping sources of one owner.
     */
    protected assertGroup(items: T[]) : void {
        // `names` are stored names, local to their source: only a name
        // its own mount also answers as a key is a public key, and
        // only a public key another source answers too collides.
        // Collisions among keys no mount enumerates surface in
        // `resolve`.
        for (const item of items) {
            for (const name of item.mount.names || []) {
                if (typeof item.mount.resolve(name) === 'undefined') {
                    continue;
                }

                const shared = items.some((other) => other !== item &&
                    typeof other.mount.resolve(name) !== 'undefined');

                if (shared) {
                    throw overlap();
                }
            }
        }

        // a nested mount serves its (root) relation as a whole:
        // another mount answering the relation itself, or serving the
        // same relation, would split one key between two sources.
        for (const item of items) {
            const { relation } = item.mount;

            if (typeof relation === 'undefined') {
                continue;
            }

            for (const other of items) {
                if (other === item) {
                    continue;
                }

                if (typeof other.mount.resolve(relation) !== 'undefined') {
                    throw overlap();
                }

                if (other.mount.relation === relation) {
                    throw overlap();
                }
            }
        }
    }

    get size(): number {
        return this.items.length;
    }

    /**
     * The sources of `owner`; none for an undefined owner.
     */
    protected itemsOf(owner: unknown) : T[] {
        if (typeof owner === 'undefined') {
            return [];
        }

        return this.items.filter((item) => this.isOwnedBy(item, owner));
    }

    /**
     * Whether `owner` is one of the owners of `item`.
     */
    protected isOwnedBy(item: T, owner: unknown) : boolean {
        return (this.owners.get(item) || []).includes(owner);
    }

    /**
     * The sources serving `scope`.
     */
    protected itemsAt(scope: string) : T[] {
        return this.itemsOf(this.ownerAt(scope));
    }

    /**
     * Resolve a key to the source serving it. At the root: an undotted
     * name of a flat mount, or `<relation>.<key>` of a nested one.
     * Which keys a source answers is up to its mount, except that a
     * mount without a relation is never asked for a dotted key, so even
     * an open custom mount cannot capture a relation path. Below the
     * root: `<scope>.<name>` with `<name>` the last segment, answered
     * by a flat mount of a source owned by the scope's owner.
     */
    resolve(key: string): KeyValueResolved<T> | undefined {
        const found = this.resolveAmong(this.itemsAt(''), key);

        if (found) {
            return found;
        }

        const split = splitScope(key);

        if (!split) {
            return undefined;
        }

        const [scope, name] = split;
        const scoped = this.resolveAmong(
            this.itemsAt(scope).filter((item) => typeof item.mount.relation === 'undefined'),
            name,
        );

        return scoped ? { ...scoped, scope } : undefined;
    }

    /**
     * Resolve a key relative to one scope among `items`: an undotted
     * name of a flat mount, or `<relation>.<key>` of a nested one.
     */
    protected resolveAmong(items: T[], key: string) : KeyValueResolved<T> | undefined {
        let found: KeyValueResolved<T> | undefined;
        const dotted = key.includes('.');

        for (const item of items) {
            if (dotted && typeof item.mount.relation === 'undefined') {
                continue;
            }

            const stored = item.mount.resolve(key);

            if (typeof stored === 'undefined') {
                continue;
            }

            if (found) {
                throw overlap();
            }

            const { relation } = item.mount;

            found = {
                source: item,
                scope: '',
                key: stored,
                // a nested key is named relative to its relation.
                name: typeof relation === 'undefined' ? key : key.substring(relation.length + 1),
            };
        }

        return found;
    }

    isRelation(name: string): boolean {
        return this.itemsAt('').some((item) => item.mount.relation === name);
    }

    isRelationKey(key: string): boolean {
        return this.itemsAt('').some((item) => typeof item.mount.relation !== 'undefined' &&
            typeof item.mount.resolve(key) !== 'undefined');
    }

    /**
     * Refuse keys an owner (default: the root's) stores itself when a
     * source of the same owner also serves them.
     */
    assertNoOverlap(keys: string[], owner: unknown = this.ownerAt('')): void {
        const items = this.itemsOf(owner);

        for (const key of keys) {
            if (this.resolveAmong(items, key)) {
                throw overlap();
            }
        }
    }

    /**
     * The scope a requested field addresses: the one it resolves in,
     * or for a key no source serves the root when undotted, else the
     * relation path before its last segment.
     */
    protected scopeOfField(name: string) : string {
        const resolved = this.resolve(name);

        if (resolved) {
            return resolved.scope;
        }

        const split = splitScope(name);

        return split ? split[0] : '';
    }

    /**
     * The names to load per source and scope, keyed by stored name.
     *
     * A flat source loads at the root and at every scope among
     * `options.scopes` addressing its owner: explicit includes of the
     * scope load the served ones among them; without includes every
     * declared name minus the excluded loads (all entries when the
     * mount declares no names, minus the excluded ones at mount time).
     * Keys of a nested source never count as includes of a flat one.
     *
     * A nested source (`mount.relation`, root only): requested keys
     * load those stored names; otherwise an included relation
     * (`options.relations`) loads every entry minus the excluded;
     * neither loads nothing.
     *
     * A source with nothing to load is omitted.
     */
    select(fields: KeyValueSelectField[], options: KeyValueSelectOptions = {}): KeyValueSelection<T>[] {
        const relations = options.relations || [];
        const scopes = [''];

        for (const scope of options.scopes || []) {
            if (!scopes.includes(scope)) {
                scopes.push(scope);
            }
        }

        const flatFields = new Map<string, KeyValueSelectField[]>();

        for (const field of fields) {
            if (this.isRelationKey(field.name)) {
                continue;
            }

            const scope = this.scopeOfField(field.name);
            const list = flatFields.get(scope);

            if (list) {
                list.push(field);
            } else {
                flatFields.set(scope, [field]);
            }
        }

        const output: KeyValueSelection<T>[] = [];
        const root = this.ownerAt('');

        for (const item of this.items) {
            if (typeof item.mount.relation !== 'undefined') {
                if (typeof root === 'undefined' || !this.isOwnedBy(item, root)) {
                    continue;
                }

                const selection = this.selectNested(item, fields, relations.includes(item.mount.relation));

                if (selection) {
                    output.push(selection);
                }

                continue;
            }

            for (const scope of scopes) {
                const scopeOwner = this.ownerAt(scope);

                if (typeof scopeOwner === 'undefined' || !this.isOwnedBy(item, scopeOwner)) {
                    continue;
                }

                const selection = this.selectFlat(item, scope, (flatFields.get(scope) || [])
                    .map((field) => ({ ...field, name: this.nameInScope(field.name, scope) })));

                if (selection) {
                    output.push(selection);
                }
            }
        }

        return output;
    }

    /**
     * The name of a field relative to its scope.
     */
    protected nameInScope(name: string, scope: string) : string {
        return scope.length === 0 ? name : name.substring(scope.length + 1);
    }

    protected selectFlat(item: T, scope: string, fields: KeyValueSelectField[]) : KeyValueSelection<T> | undefined {
        const includes = fields.filter((field) => field.operator !== FieldOperator.EXCLUDE);

        if (includes.length > 0) {
            const names = this.resolveNames(item, includes);

            return names.length > 0 ?
                {
                    source: item,
                    scope,
                    names,
                } :
                undefined;
        }

        const excluded = this.resolveNames(item, fields);

        if (!item.mount.names) {
            return excluded.length > 0 ?
                {
                    source: item,
                    scope,
                    names: undefined,
                    excluded,
                } :
                {
                    source: item,
                    scope,
                    names: undefined,
                };
        }

        const names = item.mount.names.filter((name) => !excluded.includes(name));

        // every served name excluded: nothing to load, rather than
        // a load without a name restriction.
        return names.length > 0 ?
            {
                source: item,
                scope,
                names,
            } :
            undefined;
    }

    protected selectNested(
        item: T,
        fields: KeyValueSelectField[],
        included: boolean,
    ) : KeyValueSelection<T> | undefined {
        const names = this.resolveNames(
            item,
            fields.filter((field) => field.operator !== FieldOperator.EXCLUDE),
        );

        if (names.length > 0) {
            return {
                source: item,
                scope: '',
                names,
            };
        }

        if (!included) {
            return undefined;
        }

        const excluded = this.resolveNames(
            item,
            fields.filter((field) => field.operator === FieldOperator.EXCLUDE),
        );

        return excluded.length > 0 ?
            {
                source: item,
                scope: '',
                names: undefined,
                excluded,
            } :
            {
                source: item,
                scope: '',
                names: undefined,
            };
    }

    /**
     * The distinct stored names `item` serves among `fields`.
     */
    protected resolveNames(item: T, fields: KeyValueSelectField[]) : string[] {
        const names : string[] = [];

        for (const field of fields) {
            const stored = item.mount.resolve(field.name);

            if (typeof stored !== 'undefined' && !names.includes(stored)) {
                names.push(stored);
            }
        }

        return names;
    }

    mount(
        records: ObjectLiteral[],
        selection: KeyValueSelection<T>,
        rows: ObjectLiteral[],
        read: KeyValueRowReader,
    ): void {
        const byParent = new Map<unknown, ObjectLiteral[]>();

        for (const row of rows) {
            const parent = normalizeKeyValueParent(read.parentOfRow(row));
            const list = byParent.get(parent);

            if (list) {
                list.push(row);
            } else {
                byParent.set(parent, [row]);
            }
        }

        const names = selection.names ? new Set(selection.names) : undefined;
        const excluded = selection.excluded ? new Set(selection.excluded) : undefined;

        for (const record of records) {
            // no prototype: a stored name such as `__proto__` stays an
            // own property instead of reaching the prototype setter.
            const values: Record<string, unknown> = Object.create(null);

            // a flat mount mounts a requested name without a row as
            // null; a nested map leaves it absent.
            if (typeof selection.source.mount.relation === 'undefined') {
                for (const name of selection.names || []) {
                    values[name] = null;
                }
            }

            for (const row of byParent.get(normalizeKeyValueParent(read.parentOf(record))) || []) {
                const name = read.nameOfRow(row);

                if (names && !names.has(name)) {
                    continue;
                }

                if (excluded && excluded.has(name)) {
                    continue;
                }

                values[name] = selection.source.decode(row);
            }

            selection.source.mount.apply(record, values);
        }
    }
}
