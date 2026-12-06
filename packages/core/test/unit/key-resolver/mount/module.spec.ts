/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral, SchemaKey } from '../../../../src';
import {
    ITSELF,
    assertKeyMountOverlap,
    flatKeyMount,
    isBaseError,
    isKeyMountName,
    ne,
    not,
    prefixKeyMount,
    projectKeyRead,
    startsWith,
} from '../../../../src';

const settings = flatKeyMount(['locale', 'theme']);
const attributes = prefixKeyMount('attributes');

function expectFeature(fn: () => unknown, feature: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { feature?: string }).feature).toEqual(feature);
}

function read(name: string, extra: Partial<SchemaKey> = {}) : SchemaKey {
    return {
        schema: 'user',
        name,
        ...extra,
    };
}

describe('src/key-resolver/mount', () => {
    describe('flatKeyMount', () => {
        it('serves exactly the declared names, never a dotted one', () => {
            const mount = flatKeyMount(['locale', 'theme']);

            expect(mount.resolve('locale')).toEqual('locale');
            expect(mount.resolve('email')).toBeUndefined();
            expect(mount.resolve('user.locale')).toBeUndefined();
            expect(mount.names).toEqual(['locale', 'theme']);
        });

        it('takes a free-form key segment', () => {
            expect(flatKeyMount(['2fa', 'oidc:sub', 'app-theme']).names).toEqual(['2fa', 'oidc:sub', 'app-theme']);
        });

        it('refuses a name that is no undotted free-form key', () => {
            for (const name of ['', 'app.theme', '__proto__', 'constructor', 'a b', '-locale']) {
                expectFeature(() => flatKeyMount([name]), 'key-resolver:name');
            }
        });
    });

    describe('prefixKeyMount', () => {
        it('resolves the keys below the prefix, dots kept', () => {
            const mount = prefixKeyMount('attributes');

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

            prefixKeyMount('attributes').apply(entity, values);

            expect(entity.attributes.department).toEqual('sales');
            expect(Object.getPrototypeOf(entity.attributes)).toBe(Object.prototype);
            expect(Object.getOwnPropertyDescriptor(entity.attributes, '__proto__')?.value).toEqual('x');
        });

        it('refuses a prefix that is no valid wildcard prefix', () => {
            for (const prefix of ['', 'a.b', 'attributes.*', 'a b', '__proto__', 'constructor', '2fa']) {
                expectFeature(() => prefixKeyMount(prefix), 'key-resolver:name');
            }
        });

        it('extends the map it wrote in the same round, and replaces it in another', () => {
            // an entity two relation paths of a read reach (the root and a
            // relation) carries the keys of both reads.
            const mount = prefixKeyMount('attributes');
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

            prefixKeyMount('attributes').apply(entity, { a: 'A' });

            expect(entity.attributes).toEqual({ a: 'A' });
            expect(foreign).toEqual({ stale: true });
        });
    });

    it('counts the prefix itself as a name of a prefix mount (a whole-prefix read)', () => {
        expect(isKeyMountName(prefixKeyMount('attributes'), 'attributes')).toBe(true);
        expect(isKeyMountName(prefixKeyMount('attributes'), 'attributes.a')).toBe(true);
        expect(isKeyMountName(flatKeyMount(['locale']), 'locale')).toBe(true);
        expect(isKeyMountName(flatKeyMount(['locale']), 'attributes')).toBe(false);
    });

    describe('overlap', () => {
        const locale = flatKeyMount(['locale']);

        it('refuses two mounts of one schema serving one name', () => {
            expectFeature(() => assertKeyMountOverlap([locale, flatKeyMount(['locale', 'theme'])]), 'key-resolver:overlap');
            expect(() => assertKeyMountOverlap([locale, flatKeyMount(['locale'])]))
                .toThrow('Two key resolvers of one schema serve the key "locale".');
            expect(() => assertKeyMountOverlap([prefixKeyMount('attributes'), prefixKeyMount('attributes')]))
                .toThrow('Two key resolvers of one schema serve the key "attributes".');
        });

        it('refuses two entries sharing one mount instance', () => {
            expectFeature(() => assertKeyMountOverlap([locale, locale]), 'key-resolver:overlap');

            const attributes = prefixKeyMount('attributes');

            expectFeature(() => assertKeyMountOverlap([attributes, attributes]), 'key-resolver:overlap');
        });

        it('refuses two mounts of one prefix, or a prefix another mount serves as a name', () => {
            expectFeature(() => assertKeyMountOverlap([
                prefixKeyMount('attributes'),
                prefixKeyMount('attributes'),
            ]), 'key-resolver:overlap');

            expectFeature(() => assertKeyMountOverlap([
                prefixKeyMount('attributes'),
                flatKeyMount(['attributes']),
            ]), 'key-resolver:overlap');
        });

        it('accepts prefixes sharing a leading substring, and a prefix next to a flat mount', () => {
            expect(() => assertKeyMountOverlap([
                prefixKeyMount('attr'),
                prefixKeyMount('attributes'),
                locale,
            ])).not.toThrow();
        });
    });

    describe('projectKeyRead', () => {
        describe('flat', () => {
            it('loads every served name of records read without a fieldset', () => {
                expect(projectKeyRead(settings, { keys: [], whole: true })).toEqual({ names: ['locale', 'theme'] });
            });

            it('loads only the requested names', () => {
                expect(projectKeyRead(settings, { keys: [read('theme')], whole: true })).toEqual({ names: ['theme'] });
            });

            it('loads nothing for records narrowed to other fields', () => {
                expect(projectKeyRead(settings, { keys: [], whole: false })).toBeUndefined();
            });

            it('subtracts exclusions', () => {
                expect(projectKeyRead(settings, {
                    keys: [read('theme', { excluded: true })],
                    whole: true,
                })).toEqual({ names: ['locale'] });
            });

            it('loads nothing when every served name is excluded', () => {
                expect(projectKeyRead(settings, {
                    keys: [read('theme', { excluded: true }), read('locale', { excluded: true })],
                    whole: true,
                })).toBeUndefined();
            });
        });

        describe('prefix', () => {
            it('loads every key of a whole-prefix read, leaving its name suffix condition and exclusions to the mount and the post-fetch pass', () => {
            // a load never narrows by a negation: under a case-insensitive
            // collation `not like 'app.%'` or `not in ('salary')` would
            // drop `APP.secret` or `SALARY`, which the case-sensitive
            // post-fetch pass keeps.
                expect(projectKeyRead(attributes, {
                    keys: [
                        read('attributes', { nameSuffixCondition: not(startsWith(ITSELF, 'app.')) }),
                        read('attributes', { nameSuffixCondition: ne(ITSELF, 'salary') }),
                        read('attributes.salary', { excluded: true }),
                    ],
                    whole: false,
                })).toEqual({
                    names: undefined,
                    excluded: ['salary'],
                });
            });

            it('loads the requested keys, dots kept', () => {
                expect(projectKeyRead(attributes, {
                    keys: [read('attributes.department'), read('attributes.app.theme')],
                    whole: true,
                })).toEqual({ names: ['department', 'app.theme'] });
            });

            it('never loads a prefix for a read without a fieldset', () => {
                expect(projectKeyRead(attributes, { keys: [], whole: true })).toBeUndefined();
            });
        });
    });
});
