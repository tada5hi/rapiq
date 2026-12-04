/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import { eq } from '@rapiq/core';
import {
    assertKeyValueNames,
    assertKeyValueOverlap,
    defineKeyValueSource,
    flatKeyValueMount,
    prefixKeyValueMount,
} from '../../../src';
import { isKeyValueMountName } from '../../../src/key-value/mount/module';
import { encodeKeyValueOperand } from '../../../src/key-value/source';
import { expectFeature } from './utils';

describe('src/key-value/mount', () => {
    describe('flatKeyValueMount', () => {
        it('serves exactly the declared names, never a dotted one', () => {
            const mount = flatKeyValueMount(['locale', 'theme']);

            expect(mount.resolve('locale')).toEqual('locale');
            expect(mount.resolve('email')).toBeUndefined();
            expect(mount.resolve('user.locale')).toBeUndefined();
            expect(mount.names).toEqual(['locale', 'theme']);
        });

        it('takes a free-form key segment', () => {
            expect(flatKeyValueMount(['2fa', 'oidc:sub', 'app-theme']).names).toEqual(['2fa', 'oidc:sub', 'app-theme']);
        });

        it('refuses a name that is no undotted free-form key', () => {
            for (const name of ['', 'app.theme', '__proto__', 'constructor', 'a b', '-locale']) {
                expectFeature(() => flatKeyValueMount([name]), 'key-value:key');
            }
        });
    });

    describe('prefixKeyValueMount', () => {
        it('resolves the keys below the prefix, dots kept', () => {
            const mount = prefixKeyValueMount('attributes');

            expect(mount.resolve('attributes.department')).toEqual('department');
            expect(mount.resolve('attributes.app.theme')).toEqual('app.theme');
            expect(mount.resolve('attributes')).toBeUndefined();
            expect(mount.resolve('attributes.')).toBeUndefined();
            expect(mount.resolve('attributesx.a')).toBeUndefined();
            expect(mount.prefix).toEqual('attributes');
        });

        it('mounts the values as a plain object under the prefix', () => {
            const entity : ObjectLiteral = { id: 1 };
            const values : Record<string, unknown> = Object.create(null);

            const proto = '__proto__';

            values.department = 'sales';
            values[proto] = 'x';

            prefixKeyValueMount('attributes').apply(entity, values);

            expect(entity.attributes.department).toEqual('sales');
            expect(Object.getPrototypeOf(entity.attributes)).toBe(Object.prototype);
            expect(Object.getOwnPropertyDescriptor(entity.attributes, '__proto__')?.value).toEqual('x');
        });

        it('refuses a prefix that is no valid wildcard prefix', () => {
            for (const prefix of ['', 'a.b', 'attributes.*', 'a b', '__proto__', 'constructor', '2fa']) {
                expectFeature(() => prefixKeyValueMount(prefix), 'key-value:prefix');
            }
        });

        it('extends the map it wrote in the same round, and replaces it in another', () => {
            // an entity two scopes of a read reach (the root and a
            // relation) carries the keys of both reads.
            const mount = prefixKeyValueMount('attributes');
            const entity : ObjectLiteral = { id: 1 };
            const round = new WeakSet<ObjectLiteral>();

            mount.apply(entity, { a: 'A' }, round);
            mount.apply(entity, { b: 'B' }, round);

            expect(entity.attributes).toEqual({ a: 'A', b: 'B' });

            mount.apply(entity, {}, new WeakSet());

            expect(entity.attributes).toEqual({});
        });

        it('replaces a map it did not write', () => {
            const foreign = { stale: true };
            const entity : ObjectLiteral = { id: 1, attributes: foreign };

            prefixKeyValueMount('attributes').apply(entity, { a: 'A' });

            expect(entity.attributes).toEqual({ a: 'A' });
            expect(foreign).toEqual({ stale: true });
        });
    });

    it('counts the prefix itself as a name of a prefix mount (a whole-prefix read)', () => {
        expect(isKeyValueMountName(prefixKeyValueMount('attributes'), 'attributes')).toBe(true);
        expect(isKeyValueMountName(prefixKeyValueMount('attributes'), 'attributes.a')).toBe(true);
        expect(isKeyValueMountName(flatKeyValueMount(['locale']), 'locale')).toBe(true);
        expect(isKeyValueMountName(flatKeyValueMount(['locale']), 'attributes')).toBe(false);
    });

    describe('defineKeyValueSource', () => {
        it('applies the defaults', () => {
            const source = defineKeyValueSource({ keys: ['locale'] });

            expect(source.keyColumn).toEqual('name');
            expect(source.valueColumn).toEqual('value');
            expect(source.condition).toBeUndefined();
            expect(source.decode({ value: 'de' })).toEqual('de');
            expect(source.encode('de', 'locale')).toEqual({ value: 'de' });
            expect(source.mount.names).toEqual(['locale']);
        });

        it('keeps the declared columns, condition and codec', () => {
            const condition = eq('kind', 'ui');
            const source = defineKeyValueSource({
                prefix: 'attributes',
                keyColumn: 'key',
                valueColumn: 'val',
                condition,
                decode: (row) => `${row.val}!`,
            });

            expect(source.mount.prefix).toEqual('attributes');
            expect(source.condition).toBe(condition);
            expect(source.decode({ val: 'x' })).toEqual('x!');
        });

        it('refuses both or neither of keys and prefix', () => {
            expectFeature(() => defineKeyValueSource({}), 'key-value:keys-or-prefix');
            expectFeature(() => defineKeyValueSource({ keys: ['a'], prefix: 'b' }), 'key-value:keys-or-prefix');
        });

        it('refuses a key or a prefix outside the key grammar', () => {
            expectFeature(() => defineKeyValueSource({ keys: ['locale', 'a b'] }), 'key-value:key');
            expectFeature(() => defineKeyValueSource({ prefix: '__proto__' }), 'key-value:prefix');
        });

        it('encodes scalars as strings and refuses anything else', () => {
            expect(encodeKeyValueOperand('x')).toEqual({ value: 'x' });
            expect(encodeKeyValueOperand(5)).toEqual({ value: '5' });
            expect(encodeKeyValueOperand(5n)).toEqual({ value: '5' });
            expect(encodeKeyValueOperand(true)).toEqual({ value: 'true' });
            expect(encodeKeyValueOperand(NaN)).toBeUndefined();
            expect(encodeKeyValueOperand({})).toBeUndefined();
        });
    });

    describe('overlap', () => {
        const locale = flatKeyValueMount(['locale']);

        it('refuses two mounts of one owner serving one name', () => {
            expectFeature(() => assertKeyValueOverlap([
                { mount: locale, owners: [''] },
                { mount: flatKeyValueMount(['locale', 'theme']), owners: [''] },
            ]), 'key-value:overlap');
        });

        it('refuses an overlap at one of several owners', () => {
            expectFeature(() => assertKeyValueOverlap([
                { mount: locale, owners: ['', 'user'] },
                { mount: flatKeyValueMount(['locale']), owners: ['user'] },
            ]), 'key-value:overlap');
        });

        it('refuses two entries sharing one mount instance', () => {
            expectFeature(() => assertKeyValueOverlap([
                { mount: locale, owners: [''] },
                { mount: locale, owners: [''] },
            ]), 'key-value:overlap');

            const attributes = prefixKeyValueMount('attributes');

            expectFeature(() => assertKeyValueOverlap([
                { mount: attributes, owners: [''] },
                { mount: attributes, owners: [''] },
            ]), 'key-value:overlap');
        });

        it('accepts one entry listing an owner twice', () => {
            expect(() => assertKeyValueOverlap([
                { mount: locale, owners: ['', ''] },
                { mount: prefixKeyValueMount('attributes'), owners: ['', ''] },
            ])).not.toThrow();
        });

        it('accepts one name served for different owners', () => {
            expect(() => assertKeyValueOverlap([
                { mount: locale, owners: [''] },
                { mount: flatKeyValueMount(['locale']), owners: ['user'] },
            ])).not.toThrow();
        });

        it('refuses two mounts of one prefix, or a prefix another mount serves as a name', () => {
            expectFeature(() => assertKeyValueOverlap([
                { mount: prefixKeyValueMount('attributes'), owners: [''] },
                { mount: prefixKeyValueMount('attributes'), owners: [''] },
            ]), 'key-value:overlap');

            expectFeature(() => assertKeyValueOverlap([
                { mount: prefixKeyValueMount('attributes'), owners: [''] },
                { mount: flatKeyValueMount(['attributes']), owners: [''] },
            ]), 'key-value:overlap');
        });

        it('accepts prefixes sharing a leading substring, and a prefix next to a flat mount', () => {
            expect(() => assertKeyValueOverlap([
                { mount: prefixKeyValueMount('attr'), owners: [''] },
                { mount: prefixKeyValueMount('attributes'), owners: [''] },
                { mount: locale, owners: [''] },
            ])).not.toThrow();
        });

        it('refuses a mount serving a name its owner stores itself', () => {
            expectFeature(() => assertKeyValueNames(locale, ['id', 'locale']), 'key-value:overlap');
            expectFeature(() => assertKeyValueNames(prefixKeyValueMount('attributes'), ['attributes.x']), 'key-value:overlap');
            expect(() => assertKeyValueNames(prefixKeyValueMount('attributes'), ['id', 'name'])).not.toThrow();
        });

        it('refuses a prefix named like a column or a relation of its owner', () => {
            // the prefix would take over the keys of that relation
            // (`user.name` read as the key `name` below a prefix `user`).
            expectFeature(() => assertKeyValueNames(prefixKeyValueMount('user'), ['id', 'user']), 'key-value:overlap');
        });
    });
});
